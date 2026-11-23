/* Transitions, not repeated progress snapshots, drive notification feedback. */
((root) => {
  const isAlert = task => ["error", "warning"].includes(task.severity) ||
    ["error", "warning", "interrupted"].includes(task.phase);
  const terminal = task => !task.running &&
    ["complete", "error", "cancelled", "interrupted"].includes(task.phase) && !task.severity;
  const newest = (tasks, field) => [...tasks].sort((a, b) => (b[field] || 0) - (a[field] || 0))[0];
  class Tracker {
    constructor() { this.previous = null; this.active = null; this.lastFinished = null; this.expires = 0; }
    update(tasks, now = Date.now()) {
      const initial = this.previous === null;
      const started = initial ? [] : tasks.filter(task => task.running && !this.previous.get(task.id)?.running);
      const finished = initial ? [] : tasks.filter(task => terminal(task) &&
        (!this.previous.has(task.id) || this.previous.get(task.id).running));
      const alerts = initial ? [] : tasks.filter(task => isAlert(task) &&
        (!this.previous.has(task.id) || !isAlert(this.previous.get(task.id))));
      this.active = newest(tasks.filter(task => task.running), "startedAt") || null;
      if (finished.length) {
        this.lastFinished = newest(finished, "finishedAt");
        this.expires = now + 4000;
      }
      if (this.lastFinished && !tasks.some(task => task.id === this.lastFinished.id)) this.lastFinished = null;
      this.previous = new Map(tasks.map(task => [task.id, {...task}]));
      const sound = alerts.length ? (alerts.some(task => task.phase === "error" || task.severity === "error") ? "failure" : "warning")
        : finished.some(task => task.phase === "complete") ? "complete"
        : started.length ? "start" : null;
      return {started: started.length > 0, finished: finished.length > 0, sound};
    }
    compact(now = Date.now()) {
      if (this.active) return {task: this.active, fading: false};
      if (!this.lastFinished || now >= this.expires + 600) return null;
      return {task: this.lastFinished, fading: now >= this.expires};
    }
  }
  if (typeof module === "object" && module.exports) module.exports = {Tracker};
  else root.NotificationFeedback = {Tracker};
})(globalThis);
