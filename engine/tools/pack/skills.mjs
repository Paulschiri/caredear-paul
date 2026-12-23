// What the context pack tells an AI assistant about skills and changes, and Paul's version. The architecture document
// uses these too (tools/docs/content.mjs).

export const VERSION = '0.17';

export const CHANGE_CLASSES = [
  ['Green', 'Wording, a task template, a new export column from an existing view', 'Draft it; the owner or a manager applies it', 'Validation; settings_versions row'],
  ['Amber', 'A new pipeline stage, a role permission, a plugin setting', 'Draft it and explain the impact; the owner approves', 'Validation; nothing left orphaned'],
  ['Red', 'A new table or column, a new plugin, anything touching audit, consent or erasure', 'Draft a request for the consultant', 'Migration with tests; backup first'],
];

export const SKILLS = [
  ['client-brief', 'One-page brief before a meeting, from the client 360 view, recent interactions and notes.md'],
  ['pipeline-review', 'Weekly review: deals by stage, value, stale items, what to chase'],
  ['follow-ups', 'Overdue tasks and clients with no contact for N days; proposes tasks'],
  ['draft-email', 'Drafts a reply or follow-up as a send_email proposal, recipient shown'],
  ['import-list', 'Maps a CSV in inbound_drop to proposals for people, roles and sites, matching existing people first, with the consent source'],
  ['data-quality', 'Duplicates, missing emails, missing files, stale exports'],
  ['erasure-helper', 'Finds everything about a person, in every role and in free text, and drafts the erasure checklist'],
  ['access-request', 'Gathers a subject access pack for a person to check'],
  ['settings-change', 'Classifies a requested change and drafts the config.yaml diff'],
  ['explain-paul', 'Answers "how does Paul work?" from the context pack'],
];
