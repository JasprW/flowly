/** How an auto review's rework message begins (AUTO-REVIEW-SPEC §3.2): Flowly sends it in the user's place. */
export const reworkMark = "[Flowly auto review";
/** Provider injections (task notices, reminders, slash-command echoes) and messages one agent sends another. */
const injected = /^(<task-notification|<system-reminder|<command-|<local-command|<paseo-system)/;

/** A `user_message` no person wrote: an injection, or Flowly's own rework message. */
export function machineMessage(text: string) {
  const value = text.trimStart();
  return injected.test(value) || value.startsWith(reworkMark);
}
