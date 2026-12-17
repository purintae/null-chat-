import { usernameFromInput } from '@/shared/names';

function fold(value: string): string {
  return value.normalize('NFC').toLocaleLowerCase('th');
}

/** Prepare the query once per list. Keep @ literal in display names, but accept @handles and invite links for usernames. */
export function personMatcher(query: string) {
  const name = fold(query.trim());
  if (!name) return null;
  const handle = usernameFromInput(query);
  return (displayName: string, username: string) =>
    fold(displayName).includes(name) || (handle !== '' && username.toLowerCase().includes(handle));
}
