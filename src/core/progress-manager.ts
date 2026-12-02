import type { ExtractionProgress } from '../shared/types';

export type ProgressListener = (progress: ExtractionProgress) => void;

export class ProgressManager {
  private cancelled = false;
  private listeners = new Set<ProgressListener>();

  subscribe(listener: ProgressListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(progress: ExtractionProgress): void {
    for (const listener of this.listeners) {
      try {
        listener(progress);
      } catch (error) {
        console.error('Extraction progress listener failed.', error);
      }
    }
  }

  cancel(): void {
    this.cancelled = true;
    this.emit({
      stage: 'cancelled',
      percent: 0,
      message: 'Extraction cancelled by user.',
    });
  }

  isCancelled(): boolean {
    return this.cancelled;
  }

  throwIfCancelled(): void {
    if (this.cancelled) {
      throw new Error('EXTRACTION_CANCELLED');
    }
  }
}
