// Which members a visit is about: the member of the appointment, further members on it, and everybody enrolled in a group. One place says it, so that consent,
// recording, sensitive records, joining and notes all ask about the same people.
interface EventMembers { member_id?: unknown; member_ids?: unknown; roster?: unknown }
export function membersOn(event: EventMembers | null | undefined): string[] {
  const more = Array.isArray(event?.member_ids) ? (event.member_ids as string[]) : [];
  const enrolled = Array.isArray(event?.roster) ? (event.roster as Array<{ member_id: string; status: string }>).filter((e) => e.status === 'enrolled').map((e) => e.member_id) : [];
  return [...new Set([event?.member_id as string | null, ...more, ...enrolled].filter((x): x is string => Boolean(x)))];
}
