import Phaser from 'phaser';

/**
 * Works around a Phaser 4.2.1 bug: each scene's keyboard runs through the whole key queue on every DOM key event, but
 * the queue is only emptied once per frame and its duplicate check only looks at the previous event. So three key
 * events inside one frame (R down, R up, Enter down) fire the R keydown twice: a ready toggle undone, or a doubled
 * letter in a hack prompt when typing fast. This makes each scene's keyboard handle every event once.
 */
export function fixKeyboardRepeats() {
  type Plugin = { manager: { queue: KeyboardEvent[] }; __handled?: WeakSet<KeyboardEvent> };
  const proto = Phaser.Input.Keyboard.KeyboardPlugin.prototype as unknown as { update: (this: Plugin) => void };
  const update = proto.update;
  proto.update = function () {
    const all = this.manager.queue;
    const handled = (this.__handled ??= new WeakSet());
    const fresh = all.filter((event) => !handled.has(event));
    if (fresh.length === 0) return;
    for (const event of fresh) handled.add(event);
    this.manager.queue = fresh;
    try {
      update.call(this);
    } finally {
      this.manager.queue = all;
    }
  };
}
