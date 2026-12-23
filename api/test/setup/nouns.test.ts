import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { withOwnWords, type OwnWords } from '../../src/lib/nouns.js';

const W: OwnWords = { nouns: { member: { one: 'Client', many: 'Clients' }, care_manager: { one: 'Navigator', many: 'Navigators' }, episode: { one: 'Case', many: 'Cases' }, site: { one: 'Office', many: 'Offices' } }, labels: { Referrals: 'Intakes' } };
it('changes the four nouns with their capitals, articles and plurals', () => {
  for (const [given, wanted] of [['Members', 'Clients'], ['New member', 'New client'], ['Choose a member first.', 'Choose a client first.'], ['Close an episode', 'Close a case'], ['An episode is open', 'A case is open'], ['Add a site', 'Add an office'], ['The member’s care manager', 'The client’s navigator'], ['Member website', 'Client website'], [' members', ' clients'], ['Referrals', 'Intakes'], ['Care manager', 'Navigator'], ['MEMBERS', 'CLIENTS'], ['Waiting on member', 'Waiting on client'], ['Turn on member billing in ', 'Turn on client billing in ']]) expect(withOwnWords(W, given!), given).toBe(wanted);
  expect(withOwnWords({ nouns: { member: { one: 'Program participant', many: 'Program participants' } } }, 'Member and member')).toBe('Program participant and program participant'); expect(withOwnWords({ nouns: { site: { one: 'Unit', many: 'Units' } } }, 'an episode at a site')).toBe('an episode at a unit'); expect(withOwnWords(null, 'Members')).toBe('Members');
});
it('leaves other meanings, codes and addresses alone', () => { for (const t of ['A second staff member has to approve it', 'Family member', 'Household members', 'Care team member', 'Member ID', 'ss-member', '/o/member/1', 'member_id', 'member.view', 'website', 'on-site', 'Remember', 'Body site', 'Test site', 'Referrals open']) expect(withOwnWords(W, t), t).toBe(t); });
it('does not touch names and quoted words in a finished sentence', () => {
  expect(withOwnWords(W, 'Call the member Rosa Sites about “Member handbook”. Member asked twice: https://x.test/member', true)).toBe('Call the client Rosa Sites about “Member handbook”. Client asked twice: https://x.test/member');
});
it('is the same in the web app', () => expect(readFileSync('../web/src/lib/nouns.ts', 'utf8')).toBe(readFileSync('src/lib/nouns.ts', 'utf8')));
