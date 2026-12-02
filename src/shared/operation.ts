export type OperationFailureCategory =
  | 'USER_CANCELLED'
  | 'TIMEOUT'
  | 'TAB_NAVIGATED'
  | 'CONTENT_SCRIPT_DISCONNECTED'
  | 'BACKGROUND_INTERRUPTED'
  | 'PDF_GENERATION_FAILED'
  | 'DOWNLOAD_FAILED'
  | 'UNKNOWN_ABORT'
  | 'UNKNOWN_FAILURE';

export function createOperationId(): string {
  return `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/** Emit correlation-safe diagnostics. Never pass conversation or message content here. */
export function traceOperation(
  operationId: string,
  stage: string,
  state: 'started' | 'completed' | 'failed' | 'cancelled' | 'timed_out',
  details: Record<string, string | number | boolean | undefined> = {},
): void {
  console.info('[UACE_OPERATION]', {
    operationId,
    stage,
    state,
    timestamp: new Date().toISOString(),
    ...details,
  });
}

export function classifyOperationFailure(error: unknown): OperationFailureCategory {
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error);
  if (/EXTRACTION_CANCELLED|USER_CANCELLED/.test(message)) return 'USER_CANCELLED';
  if (/OPERATION_TIMED_OUT|TIMEOUT/.test(message)) return 'TIMEOUT';
  if (name === 'AbortError' || /operation was aborted|operation aborted/i.test(message)) return 'UNKNOWN_ABORT';
  if (/receiving end does not exist|could not establish connection|message port closed|disconnected/i.test(message)) {
    return 'CONTENT_SCRIPT_DISCONNECTED';
  }
  return 'UNKNOWN_FAILURE';
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return String(error);
}
