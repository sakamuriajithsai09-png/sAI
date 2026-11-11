import { supabase } from "@/integrations/supabase/client";
import { isRecord, mergePersonalization, normalizePersonalization, validatePersonalization, type Personalization } from './jarvis-personalization';

export type CloudMessageRole = "user" | "assistant" | "system";

async function assertPreferenceOwner(expectedUserId: string) {
  const userId = await getAuthenticatedUserId();
  if (userId !== expectedUserId) throw new Error('The signed-in account changed. Please try again.');
}

export async function getPersonalization(expectedUserId: string): Promise<Personalization> {
  await assertPreferenceOwner(expectedUserId);
  const { data, error } = await supabase.from('profiles').select('preferences').eq('id', expectedUserId).single();
  if (error) throw error;
  await assertPreferenceOwner(expectedUserId);
  return normalizePersonalization(isRecord(data.preferences) ? data.preferences['personalization'] : undefined);
}

export async function savePersonalization(expectedUserId: string, settings: Personalization): Promise<Personalization> {
  const validated = validatePersonalization(settings);
  await assertPreferenceOwner(expectedUserId);
  const { data, error } = await supabase.from('profiles').select('preferences').eq('id', expectedUserId).single();
  if (error) throw error;
  const preferences = mergePersonalization(data.preferences, validated);
  await assertPreferenceOwner(expectedUserId);
  // Compare the prior JSON to prevent overwriting another concurrent profile update.
  const result = await supabase.from('profiles').update({ preferences: preferences as import('@/integrations/supabase/types').Json })
    .eq('id', expectedUserId).eq('preferences', JSON.stringify(data.preferences)).select('preferences').single();
  if (result.error) throw new Error('Unable to save settings. Refresh and try again.');
  await assertPreferenceOwner(expectedUserId);
  return validated;
}

async function getAuthenticatedUserId() {
  const { data, error } = await supabase.auth.getUser();

  if (error) throw error;
  if (!data.user) throw new Error("Please sign in first.");

  return data.user.id;
}

export async function getMemories() {
  const userId = await getAuthenticatedUserId();

  const { data, error } = await supabase
    .from("user_memories")
    .select("*")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false });

  if (error) throw error;
  return data ?? [];
}

export async function addMemory(
  memory_key: string,
  memory_value: string,
  category: string,
) {
  const userId = await getAuthenticatedUserId();

  const { data, error } = await supabase
    .from("user_memories")
    .insert({
      user_id: userId,
      memory_key,
      memory_value,
      category,
    })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function updateMemory(
  id: string,
  fields: {
    memory_key?: string;
    memory_value?: string;
    category?: string;
  },
) {
  const userId = await getAuthenticatedUserId();

  const { data, error } = await supabase
    .from("user_memories")
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", userId)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function deleteMemory(id: string) {
  const userId = await getAuthenticatedUserId();

  const { error } = await supabase
    .from("user_memories")
    .delete()
    .eq("id", id)
    .eq("user_id", userId);

  if (error) throw error;
}

export async function createCloudConversation(title: string) {
  const userId = await getAuthenticatedUserId();
  const now = new Date().toISOString();

  const { data, error } = await supabase
    .from("conversations")
    .insert({
      id: crypto.randomUUID(),
      user_id: userId,
      title: title.trim() || "New conversation",
      created_at: now,
      updated_at: now,
    })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function saveCloudMessage(
  conversationId: string,
  role: CloudMessageRole,
  content: string,
) {
  const userId = await getAuthenticatedUserId();
  const now = new Date().toISOString();

  const { data, error } = await supabase
    .from("messages")
    .insert({
      id: crypto.randomUUID(),
      conversation_id: conversationId,
      user_id: userId,
      role,
      content,
      idempotency_key: crypto.randomUUID(),
      created_at: now,
    })
    .select()
    .single();

  if (error) throw error;

  const { error: updateError } = await supabase
    .from("conversations")
    .update({ updated_at: now })
    .eq("id", conversationId)
    .eq("user_id", userId);

  if (updateError) throw updateError;

  return data;
}

export async function getCloudConversations() {
  const userId = await getAuthenticatedUserId();

  const { data, error } = await supabase
    .from("conversations")
    .select("id, title, created_at, updated_at")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false });

  if (error) throw error;
  return data ?? [];
}

export async function getCloudConversationMessages(
  conversationId: string,
) {
  const userId = await getAuthenticatedUserId();

  const { data, error } = await supabase
    .from("messages")
    .select("id, conversation_id, role, content, created_at")
    .eq("conversation_id", conversationId)
    .eq("user_id", userId)
    .order("created_at", { ascending: true });

  if (error) throw error;
  return data ?? [];
}

export async function deleteAllCloudConversations() {
  const userId = await getAuthenticatedUserId();

  const { error } = await supabase
    .from("conversations")
    .delete()
    .eq("user_id", userId);

  if (error) throw error;
}
