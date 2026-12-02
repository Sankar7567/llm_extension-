import type { ExtractionDiagnostics, ExtractionWarning, MessageRole, UniversalConversation } from '../shared/types';
import type { ProgressManager } from '../core/progress-manager';
import { BasePlatformAdapter, type ExtractedRawMessage } from './base-adapter';

const CHATGPT_ROLE_UNIT_SELECTOR = [
  '[data-content-search-unit-key$=":user"]',
  '[data-content-search-unit-key$=":assistant"]',
  '[data-chatgpt-search-unit-key$=":user"]',
  '[data-chatgpt-search-unit-key$=":assistant"]',
].join(', ');

const CHATGPT_ROLE_MESSAGE_SELECTOR = [
  '[data-message-author-role="user"], [data-message-author-role="assistant"]',
  '[data-message-role="user"], [data-message-role="assistant"]',
  '[data-testid="user-message"], [data-testid="assistant-message"]',
  CHATGPT_ROLE_UNIT_SELECTOR,
].join(', ');

function roleFromElement(element: HTMLElement): MessageRole | null {
  const role = element.getAttribute('data-message-author-role') ||
    element.getAttribute('data-message-role') ||
    element.getAttribute('data-role');
  if (role === 'user' || role === 'assistant') return role;
  if (element.getAttribute('data-testid') === 'user-message') return 'user';
  if (element.getAttribute('data-testid') === 'assistant-message') return 'assistant';
  const unitKey = element.getAttribute('data-content-search-unit-key') ||
    element.getAttribute('data-chatgpt-search-unit-key') || '';
  if (unitKey.endsWith(':user')) return 'user';
  if (unitKey.endsWith(':assistant')) return 'assistant';
  return null;
}

function sourceMessageId(element: HTMLElement): string | undefined {
  const directId = element.getAttribute('data-message-id') ||
    element.getAttribute('data-chatgpt-selection-message-id');
  if (directId) return directId;
  const listedIds = (element.getAttribute('data-chatgpt-search-message-ids') || '').trim().split(/\s+/).filter(Boolean);
  if (listedIds.length === 1) return listedIds[0];
  return element.getAttribute('data-content-search-unit-key') ||
    element.getAttribute('data-chatgpt-search-unit-key') ||
    (element.hasAttribute('data-message-role') ? element.id || undefined : undefined);
}

export class ChatGPTAdapter extends BasePlatformAdapter {
  readonly id = 'chatgpt' as const;
  readonly name = 'ChatGPT';
  private historyComplete = true;
  private lastDiagnostics: ExtractionDiagnostics = {
    pageDetected: false, conversationDetected: false, messageContainerFound: false,
    userMessagesFound: 0, assistantMessagesFound: 0, totalUniqueMessages: 0, durationMs: 0, warnings: [],
    candidateTurnCount: 0, unknownRoleCandidateCount: 0,
  };

  /** Returns content-free structural diagnostics for support and regression analysis. */
  getDiagnostics(): ExtractionDiagnostics {
    return { ...this.lastDiagnostics, warnings: [...this.lastDiagnostics.warnings] };
  }

  canHandle(doc: Document, url: string): boolean {
    try {
      const host = new URL(url).hostname;
      if (host === 'chatgpt.com' || host === 'chat.openai.com') return true;
      if (host) return false;
    } catch {
      // ignore
    }
    return Boolean(doc.querySelector('[data-message-author-role]'));
  }

  override getConversationTitle(doc: Document): string {
    const navActive = this.queryFirst(doc, ['main h1', 'header h1', 'nav a[aria-current="page"]', 'title']);
    const title = navActive?.textContent?.trim() || super.getConversationTitle(doc);
    return title === 'ChatGPT' ? 'ChatGPT Conversation' : title;
  }

  /** Wait for transcript insertion and for a streaming assistant turn to settle. */
  private async waitForReady(doc: Document, url: string, timeoutMs = 5000): Promise<void> {
    const route = (() => { try { return new URL(url).pathname; } catch { return ''; } })();
    const isConversationRoute = /^\/(?:c|share)\//.test(route);
    const transcriptSelector = '[data-conversation-transcript], [aria-label="Conversation"] ol, [data-octane-server-owned-transcript]';
    const conversationRootSelector = `${transcriptSelector}, [data-thread-find-target="conversation"], [data-chatgpt-conversation-selection-target="true"]`;
    if (!isConversationRoute && !doc.querySelector(conversationRootSelector)) {
      this.lastDiagnostics = {
        pageDetected: true, conversationDetected: false, messageContainerFound: false,
        userMessagesFound: 0, assistantMessagesFound: 0, totalUniqueMessages: 0, durationMs: 0,
        warnings: ['The current ChatGPT page is not an active conversation.'],
      };
      throw new Error('ChatGPT is showing its home or new-chat page. Open a conversation before exporting.');
    }

    const startedAt = Date.now();
    let timedOut = false;
    await new Promise<void>((resolve) => {
      let stableTimer: ReturnType<typeof setTimeout> | undefined;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      let observer: MutationObserver | undefined;
      let finished = false;
      const cleanup = () => {
        if (stableTimer) clearTimeout(stableTimer);
        if (timeout) clearTimeout(timeout);
        observer?.disconnect();
      };
      const finish = () => {
        if (finished) return;
        finished = true;
        cleanup();
        resolve();
      };
      const scheduleIfReady = () => {
        if (stableTimer) clearTimeout(stableTimer);
        const hasMessages = this.findRawMessages(doc).messages.length > 0;
        const hasTranscriptTurns = Boolean(doc.querySelector(`${transcriptSelector} > li, [data-testid^="conversation-turn-"], ${CHATGPT_ROLE_MESSAGE_SELECTOR}`));
        // An empty transcript is a stable empty state. A live conversation route is allowed
        // the full timeout so asynchronous history hydration can populate it.
        const emptyNewChat = !isConversationRoute && Boolean(doc.querySelector(conversationRootSelector));
        if ((hasMessages || hasTranscriptTurns || emptyNewChat) && !isChatGptStreaming(doc)) {
          stableTimer = setTimeout(finish, 250);
        }
      };
      observer = new MutationObserver(scheduleIfReady);
      observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true });
      timeout = setTimeout(() => { timedOut = true; finish(); }, timeoutMs);
      scheduleIfReady();
    });
    this.lastDiagnostics.durationMs = Date.now() - startedAt;
    if (timedOut && isChatGptStreaming(doc)) {
      this.lastDiagnostics.warnings.push('Assistant response was still streaming when the extraction timeout elapsed.');
      throw new Error('ChatGPT is still generating a response. Wait until it stops, then retry the export.');
    }
  }

  override async loadMoreHistory(doc: Document, progress?: ProgressManager): Promise<void> {
    this.historyComplete = true;
    // ChatGPT's signed-in timeline has a reverse-flow scroll model. Until its direction and
    // history boundary are verified in Firefox, avoid moving the user's viewport and report
    // coverage as partial instead of treating the currently mounted window as the full chat.
    if (doc.querySelector('[data-app-action-timeline-scroll]')) {
      this.historyComplete = false;
      return;
    }
    const transcript = doc.querySelector<HTMLElement>('[data-conversation-transcript], [data-octane-server-owned-transcript], [data-thread-find-target="conversation"], [data-chatgpt-conversation-selection-target="true"]');
    if (!transcript) return;
    let scrollContainer: HTMLElement | null = transcript.parentElement;
    while (scrollContainer && scrollContainer !== doc.body) {
      const style = doc.defaultView?.getComputedStyle(scrollContainer);
      if (scrollContainer.scrollHeight > scrollContainer.clientHeight + 4 && (style?.overflowY === 'auto' || style?.overflowY === 'scroll')) break;
      scrollContainer = scrollContainer.parentElement;
    }
    scrollContainer ||= doc.scrollingElement as HTMLElement | null;
    if (!scrollContainer) return;

    let previousCount = this.findRawMessages(doc).messages.length;
    let stoppedAtTop = false;
    for (let step = 0; step < 20; step++) {
      progress?.throwIfCancelled();
      const priorTop = scrollContainer.scrollTop;
      scrollContainer.scrollTop = 0;
      scrollContainer.dispatchEvent(new Event('scroll', { bubbles: true }));
      await new Promise<void>((resolve) => {
        let quietTimer: ReturnType<typeof setTimeout>;
        let hardTimer: ReturnType<typeof setTimeout>;
        const observer = new MutationObserver(() => {
          clearTimeout(quietTimer);
          quietTimer = setTimeout(done, 250);
        });
        const done = () => {
          clearTimeout(quietTimer);
          clearTimeout(hardTimer);
          observer.disconnect();
          resolve();
        };
        hardTimer = setTimeout(done, 1500);
        observer.observe(transcript, { childList: true, subtree: true, attributes: true });
        quietTimer = setTimeout(done, 250);
      });
      const currentCount = this.findRawMessages(doc).messages.length;
      if (currentCount <= previousCount && (priorTop === 0 || scrollContainer.scrollTop === 0)) {
        stoppedAtTop = true;
        break;
      }
      previousCount = currentCount;
    }
    if (!stoppedAtTop) this.historyComplete = false;
  }

  override async extract(doc: Document, url: string, progress?: ProgressManager): Promise<UniversalConversation> {
    const extractionStartedAt = Date.now();
    this.lastDiagnostics = {
      pageDetected: true, conversationDetected: false, messageContainerFound: false,
      userMessagesFound: 0, assistantMessagesFound: 0, totalUniqueMessages: 0, durationMs: 0, warnings: [],
      candidateTurnCount: 0, unknownRoleCandidateCount: 0,
    };
    await this.waitForReady(doc, url);
    progress?.throwIfCancelled();
    const conversation = await super.extract(doc, url, progress);
    this.lastDiagnostics.durationMs = Date.now() - extractionStartedAt;
    this.lastDiagnostics.totalUniqueMessages = conversation.messages.length;
    this.lastDiagnostics.conversationDetected = /^\/(?:c|share)\//.test(new URL(url).pathname);
    if (conversation.messages.length === 0) {
      const transcriptFound = Boolean(doc.querySelector('[data-conversation-transcript], [data-octane-server-owned-transcript], [aria-label="Conversation"] ol, [data-thread-find-target="conversation"], [data-chatgpt-conversation-selection-target="true"]'));
      this.lastDiagnostics.messageContainerFound = transcriptFound;
      const diagnostics = this.lastDiagnostics;
      console.warn('ChatGPT extraction found no messages.', diagnostics);
      if (!diagnostics.conversationDetected) {
        throw new Error('ChatGPT is showing its home or new-chat page. Open a conversation before exporting.');
      }
      const turnContainers = doc.querySelector(`${'[data-conversation-transcript], [data-octane-server-owned-transcript], [aria-label="Conversation"] ol'} > li, [data-testid^="conversation-turn-"], [data-turn-key], [data-message-role], ${CHATGPT_ROLE_UNIT_SELECTOR}`);
      if (turnContainers) {
        throw new Error('ChatGPT conversation loaded, but no message elements with identifiable speaker roles were found. Reload the conversation and try again.');
      }
      throw new Error(transcriptFound
        ? 'ChatGPT conversation route is open, but no messages have rendered yet. Wait for the conversation to finish loading and retry.'
        : 'ChatGPT conversation route is open, but its transcript has not loaded. Wait for the conversation to finish loading and retry.');
    }
    conversation.extractionDiagnostics = { ...this.lastDiagnostics, warnings: [...this.lastDiagnostics.warnings] };
    return conversation;
  }

  protected findRawMessages(doc: Document): {
    messages: ExtractedRawMessage[];
    isComplete: boolean;
    warnings: ExtractionWarning[];
  } {
    const messages: ExtractedRawMessage[] = [];

    const warnings: ExtractionWarning[] = [];
    const transcript = doc.querySelector<HTMLElement>(
      '[data-conversation-transcript], [data-octane-server-owned-transcript], [aria-label="Conversation"] ol, [data-thread-find-target="conversation"], [data-chatgpt-conversation-selection-target="true"]'
    );
    const container = transcript || doc.querySelector<HTMLElement>('main');
    const selectors = [
      '[data-message-author-role="user"], [data-message-author-role="assistant"]',
      '[data-message-role="user"], [data-message-role="assistant"]',
      '[data-testid="user-message"], [data-testid="assistant-message"]',
      CHATGPT_ROLE_UNIT_SELECTOR,
      '[data-testid^="conversation-turn-"]',
    ];
    let nodes: HTMLElement[] = [];
    const roots: ParentNode[] = [];
    if (transcript) roots.push(transcript);
    if (container && container !== transcript) roots.push(container);
    roots.push(doc);
    for (const root of roots) {
      for (const selector of selectors) {
        const found = Array.from(root.querySelectorAll(selector)).filter((n): n is HTMLElement => n instanceof HTMLElement);
        if (found.length) { nodes = found; break; }
      }
      if (nodes.length) break;
    }
    // Some ChatGPT generations expose role directly on transcript list items. Others expose
    // role-suffixed content-search units inside a data-turn-key wrapper. The wrapper itself
    // contains both sides of a turn and must never be treated as one message.
    if (nodes.length === 0 && transcript) {
      nodes = Array.from(transcript.children).filter((n): n is HTMLElement => n instanceof HTMLElement && n.tagName === 'LI');
    }

    const uniqueNodes: HTMLElement[] = [];
    const ids = new Set<string>();
    for (const node of nodes) {
      const messageNode = node.matches(CHATGPT_ROLE_MESSAGE_SELECTOR)
        ? node
        : node.querySelector<HTMLElement>(CHATGPT_ROLE_MESSAGE_SELECTOR) || node;
      if (isHidden(messageNode, doc)) continue;
      const messageId = sourceMessageId(messageNode) || sourceMessageId(node) || '';
      if (messageId && ids.has(messageId)) continue;
      if (messageId) ids.add(messageId);
      if (uniqueNodes.some((existing) => existing === messageNode || existing.contains(messageNode))) continue;
      uniqueNodes.push(messageNode);
    }

    let userCount = 0;
    let assistantCount = 0;
    let unknownRoleCount = 0;
    for (const node of uniqueNodes) {
      const roleElement = node.matches(CHATGPT_ROLE_MESSAGE_SELECTOR)
        ? node
        : node.querySelector<HTMLElement>(CHATGPT_ROLE_MESSAGE_SELECTOR);
      let role: MessageRole | null = roleElement ? roleFromElement(roleElement) : roleFromElement(node);
      if (!role) {
        const aria = `${node.getAttribute('aria-label') || ''} ${node.getAttribute('data-role') || ''}`.toLowerCase();
        if (/\buser\b|\bhuman\b/.test(aria)) role = 'user';
        else if (/\bassistant\b|\bchatgpt\b/.test(aria)) role = 'assistant';
      }
      if (!role) {
        unknownRoleCount++;
        warnings.push({ code: 'PARSE_WARNING', message: 'A transcript turn was skipped because its speaker role could not be identified.' });
        continue;
      }
      if (role === 'user') userCount++; else assistantCount++;

      const contentRoot = roleElement || node;
      const contentSelectors = role === 'user'
        ? ['[data-user-message-copy]', '[data-user-message-bubble="true"] [dir="auto"]', '[data-user-message-bubble="true"] p', '[data-user-message-bubble="true"]', '[data-message-content]', '.whitespace-pre-wrap']
        : ['[data-markdown-text-style="assistant-message"]', '[data-assistant-markdown]', '[data-message-content]', '.markdown', '[class*="prose"]'];
      const contentEl = this.queryFirst(contentRoot, contentSelectors) || contentRoot;

      const timeEl = (roleElement || node).querySelector('time');
      messages.push({
        id: sourceMessageId(roleElement || node),
        role: role as MessageRole,
        contentEl,
        timestamp: timeEl?.getAttribute('datetime') || undefined,
      });
    }

    const isVirtualized = Boolean(doc.querySelector(
      '[data-testid="virtual-scroll-container"], [data-virtualized="true"], [data-app-action-timeline-scroll]'
    ));
    if (isVirtualized) {
      warnings.push({
        code: 'VIRTUALIZED_LIST',
        message: 'ChatGPT may virtualize off-screen messages; verify message count in preview.',
      });
    }
    if (!this.historyComplete) {
      warnings.push({ code: 'INCOMPLETE_EXTRACTION', message: 'ChatGPT history loading reached its safety limit before the transcript stopped growing.' });
    }

    this.lastDiagnostics = {
      pageDetected: true,
      conversationDetected: Boolean(transcript) || /\/(?:c|share)\//.test(locationPath(doc)),
      messageContainerFound: Boolean(transcript || nodes.length > 0),
      userMessagesFound: userCount,
      assistantMessagesFound: assistantCount,
      totalUniqueMessages: messages.length,
      durationMs: this.lastDiagnostics.durationMs,
      warnings: warnings.map((w) => w.message),
      candidateTurnCount: uniqueNodes.length,
      unknownRoleCandidateCount: unknownRoleCount,
    };
    return { messages, isComplete: !isVirtualized && this.historyComplete, warnings };
  }
}

function locationPath(doc: Document): string {
  try { return new URL(doc.location?.href || '').pathname; } catch { return ''; }
}

function isHidden(element: HTMLElement, doc: Document): boolean {
  for (let current: HTMLElement | null = element; current; current = current.parentElement) {
    if (current.hidden || current.getAttribute('aria-hidden') === 'true') return true;
    const style = doc.defaultView?.getComputedStyle(current);
    if (style?.display === 'none' || style?.visibility === 'hidden') return true;
  }
  return false;
}

function isChatGptStreaming(doc: Document): boolean {
  // Missing completion metadata is common on settled turns, so it cannot prove that
  // generation is active. Only trust explicit active-state controls/markers, and
  // ignore stale controls hidden in the page shell.
  const explicitActiveSelectors = [
    '[data-is-streaming="true"]',
    'button[data-testid*="stop"]',
    'button[aria-label*="Stop generating" i]',
  ];
  if (explicitActiveSelectors.some((selector) =>
    [...doc.querySelectorAll<HTMLElement>(selector)].some((element) => !isHidden(element, doc)))) {
    return true;
  }

  const conversationRoots = [...doc.querySelectorAll<HTMLElement>([
    '[data-conversation-transcript]',
    '[data-octane-server-owned-transcript]',
    '[data-thread-find-target="conversation"]',
    '[data-chatgpt-conversation-selection-target="true"]',
  ].join(', '))];
  const busySelector = '[aria-busy="true"]';
  return [...doc.querySelectorAll<HTMLElement>(busySelector)].some((element) =>
    !isHidden(element, doc) && conversationRoots.some((root) => root === element || root.contains(element)));
}
