import { EventEmitter } from 'node:events';
import { db } from './db.js';

export const bus = new EventEmitter();
bus.setMaxListeners(0);
export const changed = () => bus.emit('changed');

export function log(actor, message, postId = null) {
  db.run('INSERT INTO activity (at, actor, message, post_id) VALUES (?, ?, ?, ?)', Date.now(), actor, message, postId);
  changed();
}
