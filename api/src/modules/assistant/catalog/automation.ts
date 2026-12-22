// Assistant catalog: Automation rules and message templates (/api/automation).
import { route, skip } from '../catalog.js';

route('GET /api/automation/rules', 'list_automation_rules', 'List automation rules', 'read', 'Lists automation, assignment and escalation rules.', { fields: { object: 'record type' } });
route('POST /api/automation/rules', 'create_automation_rule', 'Create an automation rule', 'final', 'Creates a rule that acts on records, which may message people or call a web address.', { fields: { object: 'record type', body: 'trigger, conditions and actions' } });
route('GET /api/automation/rules/:id', 'get_automation_rule', 'Get an automation rule', 'read', 'Returns a rule and its versions. id: the rule.');
route('PUT /api/automation/rules/:id', 'update_automation_rule', 'Change an automation rule', 'final', 'Saves a new version of a rule. id: the rule.', { fields: { object: 'record type', body: 'trigger, conditions and actions' } });
route('POST /api/automation/rules/:id/enable', 'set_automation_rule_enabled', 'Turn a rule on/off', 'final', 'Turns an automation rule on or off. id: the rule.');
route('POST /api/automation/rules/:id/restore', 'restore_automation_rule_version', 'Restore an earlier rule version', 'final', 'Saves an earlier version of a rule as the current one. id: the rule.');
route('DELETE /api/automation/rules/:id', 'delete_automation_rule', 'Delete an automation rule', 'final', 'Deletes a rule. id: the rule.');
route('POST /api/automation/rules/:id/test', 'test_automation_rule', 'Test a saved rule', 'read', 'Shows what a rule would do for one record without doing it. id: the rule.', { fields: { recordId: 'record id' } });
route('POST /api/automation/test', 'test_unsaved_automation_rule', 'Test an unsaved rule', 'read', 'Shows what a rule not yet saved would do for one record.', { fields: { object: 'record type', recordId: 'record id' } });
route('GET /api/automation/runs', 'list_automation_runs', 'List automation runs', 'read', 'Lists what rules have done.', { fields: { ruleId: 'rule id', recordId: 'record id' } });
route('POST /api/automation/starter', 'install_starter_rules', 'Install the starter rules', 'final', 'Installs the starter automation rules that are missing.');
route('GET /api/automation/message-templates', 'list_automation_message_templates', 'List automation message templates', 'read', 'Lists the email and text templates rules use.');
route('PUT /api/automation/message-templates', 'save_automation_message_template', 'Save a message template', 'change', 'Creates or changes an email or text template by its key.', { fields: { key: 'template key' } });
route('GET /api/automation/messages', 'list_queued_rule_messages', 'List messages prepared by rules', 'read', 'Lists queued and sent rule messages without their wording.');
