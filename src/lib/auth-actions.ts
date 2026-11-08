export async function signOutSafely(actions: {
  cancelQueries: () => Promise<unknown>;
  clear: () => void;
  signOut: () => Promise<{ error: Error | null }>;
  navigate: () => Promise<unknown>;
}) {
  await actions.cancelQueries();
  actions.clear();
  const { error } = await actions.signOut();
  if (error) throw error;
  await actions.navigate();
}