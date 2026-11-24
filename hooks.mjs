// Hook point for autonomous starts (not used yet).
//
// The courier calls onDelivered() right after it carries a handoff or notes into a team's inbox.
// Today it does nothing: the owner opens the team in Claude Code and runs its next step by hand.
// When test runs are done, this is the one place to add automatic starts, for example:
//
//   import { spawn } from 'node:child_process';
//   if (event.autostart && event.kind === 'handoff') {
//     spawn('claude', ['-p', `${event.next} ${event.slug}`], { cwd: event.teamFolder, stdio: 'ignore', detached: true, shell: true }).unref();
//   }
//
// Turn it on with "autostart": true in courier.config.json. Keep each team's gates: a started
// team still stops and waits for the owner at every Gate.
//
// event = {
//   slug,        the book
//   from, to,    team ids: scout, architect, writing-team, designer, shopkeeper, promoter
//   kind,        'handoff' or 'notes'
//   inbox,       the folder that was filled
//   teamFolder,  the receiving team's repo folder
//   files,       the files delivered, relative to inbox
//   next,        the receiving team's usual next command, e.g. '/intake'
//   autostart,   courier.config.json "autostart" (false by default)
// }
export function onDelivered(event) {
  if (!event.autostart) return;
  // Autonomous starts go here later.
}
