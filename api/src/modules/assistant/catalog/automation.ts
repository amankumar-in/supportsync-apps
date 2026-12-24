// Assistant catalog: Automation rules and message templates (/api/automation).
import { route, skip } from '../catalog.js';

route('GET /api/automation/rules', 'list_automation_rules', 'List automation rules', 'read', 'Lists automation, assignment and escalation rules.', { fields: { object: 'record type' } });
route('POST /api/automation/rules', 'create_automation_rule', 'Create an automation rule', 'final', 'Creates a rule that acts on records, which may message people or call a web address.', { fields: { object: 'record type', body: 'trigger, conditions, actions and settings' } });
route('GET /api/automation/rules/:id', 'get_automation_rule', 'Get an automation rule', 'read', 'Returns a rule and its versions. id: the rule.');
route('PUT /api/automation/rules/:id', 'update_automation_rule', 'Change an automation rule', 'final', 'Saves a new version of a rule. id: the rule.', { fields: { object: 'record type', body: 'trigger, conditions, actions and settings' } });
route('POST /api/automation/rules/:id/enable', 'set_automation_rule_enabled', 'Turn a rule on/off', 'final', 'Turns an automation rule on or off. When runs of it wait, say what happens to them. id: the rule.', { fields: { waiting: 'finish, cancel or pause the waiting runs' } });
route('POST /api/automation/rules/:id/restore', 'restore_automation_rule_version', 'Restore an earlier rule version', 'final', 'Saves an earlier version of a rule as the current one. id: the rule.');
route('DELETE /api/automation/rules/:id', 'delete_automation_rule', 'Delete an automation rule', 'final', 'Deletes a rule. id: the rule.');
route('POST /api/automation/rules/:id/test', 'test_automation_rule', 'Test a saved rule', 'read', 'Shows what a rule would do for one record without doing it. id: the rule.', { fields: { recordId: 'record id' } });
route('POST /api/automation/test', 'test_unsaved_automation_rule', 'Test an unsaved rule', 'read', 'Shows what a rule not yet saved would do for one record.', { fields: { object: 'record type', recordId: 'record id' } });
route('GET /api/automation/runs', 'list_automation_runs', 'List automation runs', 'read', 'Lists what rules have done.', { fields: { ruleId: 'rule id', recordId: 'record id', q: 'name or number of the record', from: 'first day', to: 'last day' } });
route('POST /api/automation/starter', 'install_starter_rules', 'Install the starter rules', 'final', 'Installs the starter automation rules that are missing.');
route('GET /api/automation/messages', 'list_rule_messages', 'List messages of rules and workflows', 'read', 'Lists the texts and emails that rules and workflows sent, queued or could not send with the reason, without their wording.');
