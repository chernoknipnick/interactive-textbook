// Client gates avoid starting the pilot on ordinary accounts. The database and
// the exam function independently enforce access with the authenticated user.
async function read(client, name) {
  try {
    const query = client.rpc(name);
    const result = await (query.abortSignal ? query.abortSignal(AbortSignal.timeout(6000)) : query);
    return result.error ? null : result.data;
  } catch {
    return null;
  }
}

export async function allowed(client, role) {
  return (role === "admin" || role === "student") && await read(client, "textbook_java_pilot_role") === role;
}

export async function journalRoster(client, groups) {
  const members = await read(client, "textbook_java_pilot_roster");
  if (!Array.isArray(members)) return null;
  const allowed = new Map();
  for (const pair of members) {
    if (typeof pair?.group_id !== "string" || typeof pair?.user_id !== "string") continue;
    if (!allowed.has(pair.group_id)) allowed.set(pair.group_id, new Set());
    allowed.get(pair.group_id).add(pair.user_id);
  }
  return groups.filter(group => allowed.has(group.id)).map(group => ({
    ...group, members: group.members.filter(person => allowed.get(group.id).has(person.id))
  }));
}
