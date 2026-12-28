// Saving by itself, one save at a time. Every save carries the version the one before it answered with, so two on their way at once would meet: the second would be refused
// as if another person had changed the record. What is given while a save is on its way goes with the next one. A real change by somebody else is still refused, and what could
// not be saved stays here, the newest of it.
export type Told = 'saving' | 'saved' | 'unsaved' | 'failed';
interface Way<T> { /** Sends it and answers with the new version. */ send: (next: T, version: string | undefined) => Promise<string | undefined>; tell: (state: Told, error?: unknown) => void }

export class OneSave<T> {
  private next: { of: T } | null = null; private running: Promise<boolean> | null = null; private step: Promise<unknown> | null = null;
  constructor(private version: string | undefined, private readonly way: Way<T>) {}
  /** Something is not saved yet, or its save is still on its way. */
  get open() { return Boolean(this.next || this.running); }
  /** Changed since the last save was sent. */
  get changed() { return Boolean(this.next); }
  give(next: T) { this.next = { of: next }; this.way.tell('unsaved'); }
  /** The page read the record again: saves go on from there. */
  adopt(version: string | undefined) { this.version = version; }
  /** Saves everything given so far, also what is given meanwhile. False when something is left unsaved. */
  flush(): Promise<boolean> {
    if (this.running) return this.running;
    if (!this.next) return Promise.resolve(true);
    const run = this.all().finally(() => { this.running = null; }); this.running = run; return run;
  }
  private async all(): Promise<boolean> {
    while (this.next) {
      if (this.step) await this.step.catch(() => undefined);
      const taken = this.next; this.next = null; this.way.tell('saving');
      try { this.version = await this.way.send(taken.of, this.version); this.way.tell(this.next ? 'unsaved' : 'saved'); }
      catch (e) { this.next ??= taken; this.way.tell('failed', e); return false; }
    }
    return true;
  }
  /** Another step on the same record, such as signing it: it starts once everything is saved, and saves wait until it has ended. Without a step when something could not be saved. */
  async during<R>(work: (version: string | undefined) => Promise<R>, versionOf: (r: R) => string | undefined): Promise<{ done: R } | null> {
    if (!(await this.flush())) return null;
    while (this.step) await this.step.catch(() => undefined);
    const job = work(this.version).then((r) => { this.version = versionOf(r) ?? this.version; return r; }); this.step = job;
    try { return { done: await job }; } finally { if (this.step === job) this.step = null; }
  }
}
