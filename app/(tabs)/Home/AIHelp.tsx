import { useAppDispatch, useAppSelector } from "@/hooks/use-redux";
import { useToast } from "@/providers/toast-provider";
import { supabase } from "@/utils/supabase";
import { setUser } from "@/redux/slices/user-slice";
import Ionicons from "react-native-vector-icons/Ionicons";
import { useRouter } from "@/navigation/router-compat";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

type ChatMessage = { id: string; role: "user" | "assistant"; content: string };
type SavedConversation = { id: string; title: string; user_turn_count: number; updated_at: string };

function MarkdownText({ content }: { content: string }) {
  const lines = content.replace(/\r/g, "").split("\n");
  const blocks: { type: "paragraph" | "bullet" | "number" | "quote" | "code"; text: string; number?: string }[] = [];
  let inCode = false;
  let codeLines: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (line.trim().startsWith("```")) {
      if (inCode) {
        blocks.push({ type: "code", text: codeLines.join("\n") });
        codeLines = [];
      }
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }
    if (!line.trim()) continue;
    const heading = line.match(/^#{1,6}\s+(.+)$/);
    const bullet = line.match(/^\s*[-*+]\s+(.+)$/);
    const numbered = line.match(/^\s*(\d+)[.)]\s+(.+)$/);
    const quote = line.match(/^\s*>\s?(.*)$/);
    if (heading) blocks.push({ type: "paragraph", text: heading[1] });
    else if (bullet) blocks.push({ type: "bullet", text: bullet[1] });
    else if (numbered) blocks.push({ type: "number", number: numbered[1], text: numbered[2] });
    else if (quote) blocks.push({ type: "quote", text: quote[1] });
    else blocks.push({ type: "paragraph", text: line });
  }
  if (codeLines.length) blocks.push({ type: "code", text: codeLines.join("\n") });

  const renderInline = (value: string, keyPrefix: string) => {
    const parts = value.split(/(\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|_[^_]+_|`[^`]+`)/g);
    return parts.map((part, index) => {
      const key = `${keyPrefix}-${index}`;
      if ((part.startsWith("**") && part.endsWith("**")) || (part.startsWith("__") && part.endsWith("__"))) {
        return <Text key={key} style={styles.markdownStrong}>{part.slice(2, -2)}</Text>;
      }
      if ((part.startsWith("*") && part.endsWith("*")) || (part.startsWith("_") && part.endsWith("_"))) {
        return <Text key={key} style={styles.markdownEmphasis}>{part.slice(1, -1)}</Text>;
      }
      if (part.startsWith("`") && part.endsWith("`")) {
        return <Text key={key} style={styles.markdownInlineCode}>{part.slice(1, -1)}</Text>;
      }
      return part;
    });
  };

  return (
    <View>
      {blocks.map((block, index) => {
        if (block.type === "code") return <Text key={index} style={styles.markdownCode}>{block.text}</Text>;
        if (block.type === "bullet" || block.type === "number") {
          return (
            <View key={index} style={styles.markdownListRow}>
              <Text style={styles.markdownBullet}>{block.type === "bullet" ? "•" : `${block.number}.`}</Text>
              <Text style={styles.markdownText}>{renderInline(block.text, `list-${index}`)}</Text>
            </View>
          );
        }
        return (
          <Text key={index} style={[styles.markdownText, block.type === "quote" && styles.markdownQuote]}>
            {renderInline(block.text, `block-${index}`)}
          </Text>
        );
      })}
    </View>
  );
}

const AIHelpScreen = () => {
  const router = useRouter();
  const dispatch = useAppDispatch();
  const { user, partner } = useAppSelector((state) => state.user);
  const { toast } = useToast();
  const [consented, setConsented] = useState(!!user?.ai_relationship_context_consent_at);
  const [partnerConsented, setPartnerConsented] = useState(!!partner?.ai_relationship_context_consent_at);
  const [savingConsent, setSavingConsent] = useState(false);
  const [question, setQuestion] = useState("");
  const [conversations, setConversations] = useState<SavedConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [asking, setAsking] = useState(false);
  const scrollRef = useRef<ScrollView>(null);

  useEffect(() => setConsented(!!user?.ai_relationship_context_consent_at), [user?.ai_relationship_context_consent_at]);
  useEffect(() => {
    let active = true;
    const loadPartnerConsent = async () => {
      if (!partner?.id) {
        setPartnerConsented(false);
        return;
      }
      const { data } = await supabase.from("profiles").select("ai_relationship_context_consent_at").eq("id", partner.id).maybeSingle();
      if (active) setPartnerConsented(!!data?.ai_relationship_context_consent_at);
    };
    void loadPartnerConsent();
    return () => { active = false; };
  }, [partner?.id]);
  const bothConsented = !!user?.paid && consented && partnerConsented;
  const activeConversation = conversations.find((conversation) => conversation.id === activeConversationId) || null;

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!bothConsented || !user?.id || !user.coupleId) {
        setConversations([]);
        setActiveConversationId(null);
        setMessages([]);
        return;
      }
      const { data, error } = await supabase.from("ai_coach_conversations")
        .select("id,title,user_turn_count,updated_at")
        .eq("user_id", user.id).eq("couple_id", user.coupleId)
        .order("updated_at", { ascending: false });
      if (error) return toast("Could not load your saved guide conversations.");
      if (!active) return;
      const loaded = (data || []) as SavedConversation[];
      setConversations(loaded);
      setActiveConversationId((current) => current && loaded.some((item) => item.id === current) ? current : null);
    };
    void load();
    return () => { active = false; };
  }, [bothConsented, user?.id, user?.coupleId, toast]);

  useEffect(() => {
    let active = true;
    const loadMessages = async () => {
      if (!activeConversationId || !user?.id) {
        setMessages([]);
        return;
      }
      const { data, error } = await supabase.from("ai_coach_messages")
        .select("id,role,content,created_at")
        .eq("conversation_id", activeConversationId).eq("user_id", user.id)
        .order("created_at", { ascending: true }).order("id", { ascending: true });
      if (error) return toast("Could not load this conversation.");
      if (active) setMessages((data || []).map((message) => ({ id: message.id, role: message.role, content: message.content })));
    };
    void loadMessages();
    return () => { active = false; };
  }, [activeConversationId, user?.id, toast]);

  const updateConsent = async (nextValue: boolean) => {
    if (!user?.id) return;
    setSavingConsent(true);
    const consentAt = nextValue ? new Date().toISOString() : null;
    const { error } = await supabase.from("profiles").update({
      ai_consent_at: consentAt,
      ai_relationship_context_consent_at: consentAt,
    }).eq("id", user.id);
    setSavingConsent(false);
    if (error) return toast("We couldn't update your consent. Please try again.");
    setConsented(nextValue);
    dispatch(setUser({ ...user, ai_consent_at: consentAt, ai_relationship_context_consent_at: consentAt }));
    if (!nextValue) {
      setConversations([]);
      setActiveConversationId(null);
      setMessages([]);
    }
  };

  const createConversation = async () => {
    if (!user?.id || !user.coupleId) return;
    const { data, error } = await supabase.from("ai_coach_conversations")
      .insert({ user_id: user.id, couple_id: user.coupleId })
      .select("id,title,user_turn_count,updated_at").single();
    if (error || !data) return toast("Could not start a new conversation. Please try again.");
    setConversations((current) => [data as SavedConversation, ...current]);
    setActiveConversationId(data.id);
    setMessages([]);
    setQuestion("");
  };

  const deleteConversation = () => {
    if (!activeConversation) return;
    Alert.alert("Delete this conversation?", "Its saved messages will be permanently deleted.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => {
        void (async () => {
          const { error } = await supabase.from("ai_coach_conversations").delete().eq("id", activeConversation.id);
          if (error) return toast("Could not delete this conversation.");
          const remaining = conversations.filter((conversation) => conversation.id !== activeConversation.id);
          setConversations(remaining);
          setActiveConversationId(remaining[0]?.id || null);
          setMessages([]);
        })();
      } },
    ]);
  };

  const askCoach = async () => {
    const currentQuestion = question.trim();
    if (!currentQuestion || asking) return;
    if (!activeConversation || activeConversation.user_turn_count >= 50) return;
    setQuestion("");
    try {
      setAsking(true);
      const { data: savedQuestion, error: saveQuestionError } = await supabase.from("ai_coach_messages").insert({
        conversation_id: activeConversation.id,
        user_id: user?.id,
        role: "user",
        content: currentQuestion,
      }).select("id,role,content,created_at").single();
      if (saveQuestionError || !savedQuestion) throw saveQuestionError || new Error("Your message could not be saved.");
      setMessages((current) => [...current, { id: savedQuestion.id, role: "user", content: savedQuestion.content }]);
      const nextTurnCount = activeConversation.user_turn_count + 1;
      setConversations((current) => current.map((conversation) => conversation.id === activeConversation.id
        ? { ...conversation, user_turn_count: nextTurnCount, title: conversation.title === "New conversation" ? currentQuestion.slice(0, 120) : conversation.title, updated_at: new Date().toISOString() }
        : conversation));
      const { data, error } = await supabase.functions.invoke("relationship-coach", {
        body: { question: currentQuestion, conversationId: activeConversation.id, userMessageId: savedQuestion.id },
      });
      if (error) {
        let message = error.message || "Relationship help is unavailable right now.";
        const response = (error as any).context;
        if (response && typeof response.json === "function") {
          try {
            const payload = await response.json();
            if (payload?.error) message = payload.error;
          } catch { /* Keep the function client's message when no JSON body is available. */ }
        }
        throw new Error(message);
      }
      if (data?.error) throw new Error(data.error);
      setMessages((current) => [...current, {
        id: data?.message?.id || `assistant-${Date.now()}`,
        role: "assistant",
        content: data?.message?.content || "I couldn't prepare an answer just now. Please try again.",
      }]);
      setConversations((current) => current.map((conversation) => conversation.id === activeConversation.id
        ? { ...conversation, user_turn_count: data.user_turn_count ?? nextTurnCount, updated_at: data.message?.created_at || new Date().toISOString() }
        : conversation));
    } catch (error: any) {
      toast(error.message || "Relationship help is unavailable right now. Please try again.");
    } finally {
      setAsking(false);
    }
  };

  if (!user?.paid) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.paywall}>
          <View style={styles.emptyIcon}><Ionicons name="lock-closed" size={24} color="#a65f65" /></View>
          <Text style={styles.emptyTitle}>The Relationship Guide is part of Pro</Text>
          <Text style={styles.emptyText}>Unlock the guide, period tracker, built-in quizzes, and image quizzes with a Pro plan.</Text>
          <TouchableOpacity style={styles.paywallButton} onPress={() => router.push("/(tabs)/Settings/Payment")}>
            <Text style={styles.paywallButtonText}>See Pro options</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView style={styles.keyboardAvoid} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
        >
          <TouchableOpacity style={styles.back} onPress={() => router.back()}><Ionicons name="arrow-back" size={21} color="#554b43" /><Text style={styles.backText}>Back</Text></TouchableOpacity>
          <View style={styles.titleRow}>
            <View style={styles.heroIcon}><Ionicons name="sparkles" size={22} color="#a65f65" /></View>
            <View style={styles.titleCopy}>
              <Text style={styles.title}>Relationship Guide</Text>
              <Text style={styles.subtitle}>A private space to think things through together.</Text>
            </View>
          </View>

          <View style={styles.consentCard}>
            <View style={styles.consentCopy}>
              <Text style={styles.consentTitle}>Shared context</Text>
              <Text style={styles.body}>If both partners opt in, selected bios, couple chats, memories, plans, goals, links, and quiz activity are sent to our AI provider. The model also receives the last 8 messages in this chat; guide chats are saved privately to your account.</Text>
            </View>
            <View style={styles.consentRow}>
              <View style={{ flex: 1 }}><Text style={styles.consentStatus}>{consented ? "You have opted in to this context" : "Review and opt in to this context"}</Text></View>
              {savingConsent ? <ActivityIndicator color="#a65f65" /> : <Switch value={consented} onValueChange={updateConsent} trackColor={{ false: "#d7cec4", true: "#b9cbbd" }} thumbColor={consented ? "#6d8777" : "#fffdfa"} />}
            </View>
            {!partnerConsented && <View style={styles.waitingRow}><Ionicons name="time-outline" size={16} color="#8d735e" /><Text style={styles.waitingText}>Your partner also needs to opt in before shared context can be used.</Text></View>}
          </View>

          {bothConsented && <View style={styles.conversationHeader}>
            <View style={styles.conversationHeading}><Text style={styles.conversationTitle}>Your conversations</Text><Text style={styles.conversationHint}>Saved privately to your account</Text></View>
            <TouchableOpacity style={styles.newChatButton} onPress={() => void createConversation()}><Ionicons name="add" size={17} color="#fffdfa" /><Text style={styles.newChatText}>New chat</Text></TouchableOpacity>
          </View>}
          {bothConsented && conversations.length > 0 && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.conversationList}>
            {conversations.map((conversation) => (
                <TouchableOpacity key={conversation.id} onPress={() => { setMessages([]); setActiveConversationId(conversation.id); }} style={[styles.conversationChip, activeConversationId === conversation.id && styles.conversationChipSelected]}>
                <Text numberOfLines={1} style={[styles.conversationChipText, activeConversationId === conversation.id && styles.conversationChipTextSelected]}>{conversation.title || "New conversation"}</Text>
                <Text style={[styles.conversationChipCount, activeConversationId === conversation.id && styles.conversationChipTextSelected]}>{conversation.user_turn_count}/50</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>}
          {bothConsented && activeConversation && <View style={styles.activeChatHeader}>
                <View style={{ flex: 1 }}><Text numberOfLines={1} style={styles.activeChatTitle}>{activeConversation.title}</Text><Text style={styles.activeChatCount}>{activeConversation.user_turn_count} of 50 prompts</Text></View>
            <TouchableOpacity onPress={() => void deleteConversation()} style={styles.deleteChatButton} accessibilityRole="button" accessibilityLabel="Delete conversation"><Ionicons name="trash-outline" size={18} color="#a65f65" /></TouchableOpacity>
          </View>}

          {bothConsented ? (
            <View style={styles.chat}>
              {messages.length === 0 ? (
                <View style={styles.emptyState}>
                  <View style={styles.emptyIcon}><Ionicons name="chatbubbles-outline" size={23} color="#a65f65" /></View>
                  <Text style={styles.emptyTitle}>What would you like to talk through?</Text>
                  <Text style={styles.emptyText}>Ask for a thoughtful perspective, a conversation starter, or a small way to reconnect.</Text>
                </View>
              ) : messages.map((message) => (
                <View key={message.id} style={[styles.messageRow, message.role === "user" && styles.userMessageRow]}>
                  {message.role === "assistant" && <View style={styles.avatar}><Ionicons name="sparkles" size={14} color="#a65f65" /></View>}
                  <View style={[styles.bubble, message.role === "user" ? styles.userBubble : styles.assistantBubble]}>
                    {message.role === "assistant" ? <MarkdownText content={message.content} /> : <Text style={styles.userText}>{message.content}</Text>}
                  </View>
                </View>
              ))}
              {asking && <View style={styles.messageRow}><View style={styles.avatar}><Ionicons name="sparkles" size={14} color="#a65f65" /></View><View style={[styles.bubble, styles.assistantBubble, styles.typingBubble]}><ActivityIndicator size="small" color="#a65f65" /><Text style={styles.typingText}>Thinking it through…</Text></View></View>}
            </View>
          ) : (
            <View style={styles.lockedCard}><Ionicons name="lock-closed" size={18} color="#728778" /><Text style={styles.lockedText}>The guide becomes available after both partners opt in.</Text></View>
          )}

          {bothConsented && activeConversation && activeConversation.user_turn_count >= 50 && <View style={styles.limitNotice}>
            <Ionicons name="checkmark-circle-outline" size={20} color="#6d8777" />
            <View style={{ flex: 1 }}><Text style={styles.limitTitle}>This chat has reached 50 prompts</Text><Text style={styles.limitText}>Start a new chat to keep talking. Your saved conversation will stay here.</Text></View>
            <TouchableOpacity onPress={() => void createConversation()} style={styles.limitButton}><Text style={styles.limitButtonText}>New chat</Text></TouchableOpacity>
          </View>}

          <Text style={styles.disclaimer}>This is general relationship guidance, not therapy or crisis support. If anyone is unsafe, contact a trusted person or local professional support.</Text>
        </ScrollView>

        {bothConsented && !!activeConversation && activeConversation.user_turn_count < 50 && <View style={styles.composerWrap}>
          <TextInput
            style={styles.composerInput}
            multiline
            maxLength={2000}
            value={question}
            onChangeText={setQuestion}
            placeholder="Write a message…"
            placeholderTextColor="#9a8e83"
            editable={!asking}
            onSubmitEditing={askCoach}
            blurOnSubmit={false}
          />
          <TouchableOpacity style={[styles.sendButton, (!question.trim() || asking) && styles.disabled]} onPress={askCoach} disabled={!question.trim() || asking} accessibilityRole="button" accessibilityLabel="Send message">
            {asking ? <ActivityIndicator size="small" color="#fffdfa" /> : <Ionicons name="arrow-up" size={20} color="#fffdfa" />}
          </TouchableOpacity>
        </View>}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f7f2eb" },
  keyboardAvoid: { flex: 1 },
  scroll: { paddingHorizontal: 18, paddingTop: 6, paddingBottom: 18, flexGrow: 1 },
  back: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 8, alignSelf: "flex-start" },
  backText: { color: "#554b43", fontWeight: "600" },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 9, marginBottom: 17 },
  heroIcon: { width: 46, height: 46, borderRadius: 23, backgroundColor: "#f0dfdc", alignItems: "center", justifyContent: "center" },
  titleCopy: { flex: 1 },
  title: { color: "#3f3832", fontSize: 20, fontWeight: "700" },
  subtitle: { color: "#82766d", fontSize: 12, lineHeight: 17, marginTop: 3 },
  consentCard: { backgroundColor: "#fffdfa", borderRadius: 16, borderColor: "#e9dfd3", borderWidth: 1, paddingHorizontal: 14, paddingVertical: 12 },
  consentCopy: { flexDirection: "row", gap: 10, alignItems: "flex-start" },
  consentTitle: { color: "#4a413a", fontSize: 13, fontWeight: "700", width: 112, paddingTop: 1 },
  body: { color: "#82766d", fontSize: 11, lineHeight: 16, flex: 1 },
  consentRow: { borderTopColor: "#eee5da", borderTopWidth: 1, marginTop: 10, paddingTop: 9, flexDirection: "row", alignItems: "center" },
  consentStatus: { color: "#8a7f75", fontSize: 11 },
  conversationHeader: { flexDirection: "row", alignItems: "center", marginTop: 16, marginBottom: 8 },
  conversationHeading: { flex: 1 },
  conversationTitle: { color: "#4a413a", fontSize: 14, fontWeight: "700" },
  conversationHint: { color: "#988d82", fontSize: 10, marginTop: 2 },
  newChatButton: { flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: "#a65f65", paddingHorizontal: 10, paddingVertical: 7, borderRadius: 16 },
  newChatText: { color: "#fffdfa", fontSize: 11, fontWeight: "700" },
  conversationList: { gap: 7, paddingBottom: 4 },
  conversationChip: { maxWidth: 190, minWidth: 95, backgroundColor: "#fffdfa", borderWidth: 1, borderColor: "#e9dfd3", paddingHorizontal: 10, paddingVertical: 7, borderRadius: 12 },
  conversationChipSelected: { backgroundColor: "#6d8777", borderColor: "#6d8777" },
  conversationChipText: { color: "#554b43", fontSize: 11, fontWeight: "600" },
  conversationChipTextSelected: { color: "#fffdfa" },
  conversationChipCount: { color: "#988d82", fontSize: 9, marginTop: 2 },
  activeChatHeader: { flexDirection: "row", alignItems: "center", paddingVertical: 9, borderBottomWidth: 1, borderColor: "#e9dfd3", marginTop: 4 },
  activeChatTitle: { color: "#4a413a", fontSize: 13, fontWeight: "700" },
  activeChatCount: { color: "#988d82", fontSize: 10, marginTop: 2 },
  deleteChatButton: { width: 36, height: 36, borderRadius: 18, backgroundColor: "#f3e7e4", alignItems: "center", justifyContent: "center" },
  limitNotice: { flexDirection: "row", alignItems: "center", gap: 8, padding: 11, backgroundColor: "#edf1eb", borderRadius: 13, marginTop: 9 },
  limitTitle: { color: "#4f6755", fontSize: 11, fontWeight: "700" },
  limitText: { color: "#657569", fontSize: 10, lineHeight: 14, marginTop: 2 },
  limitButton: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 11, backgroundColor: "#6d8777" },
  limitButtonText: { color: "#fffdfa", fontWeight: "700", fontSize: 10 },
  waitingRow: { flexDirection: "row", alignItems: "flex-start", gap: 7, backgroundColor: "#f7f0e7", borderRadius: 10, padding: 9, marginTop: 9 },
  waitingText: { flex: 1, color: "#806b59", fontSize: 11, lineHeight: 15 },
  chat: { paddingTop: 17, paddingBottom: 8, flexGrow: 1 },
  emptyState: { alignItems: "center", justifyContent: "center", paddingHorizontal: 20, paddingVertical: 32 },
  emptyIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: "#f0dfdc", alignItems: "center", justifyContent: "center", marginBottom: 12 },
  emptyTitle: { color: "#4a413a", fontSize: 15, fontWeight: "700", textAlign: "center" },
  emptyText: { color: "#82766d", fontSize: 12, lineHeight: 18, textAlign: "center", marginTop: 6, maxWidth: 280 },
  messageRow: { flexDirection: "row", alignItems: "flex-end", gap: 7, marginBottom: 12, paddingRight: 28 },
  userMessageRow: { justifyContent: "flex-end", paddingRight: 0, paddingLeft: 38 },
  avatar: { width: 25, height: 25, borderRadius: 13, backgroundColor: "#f0dfdc", alignItems: "center", justifyContent: "center", marginBottom: 2 },
  bubble: { maxWidth: "100%", borderRadius: 17, paddingHorizontal: 14, paddingVertical: 11 },
  userBubble: { backgroundColor: "#a65f65", borderBottomRightRadius: 5 },
  assistantBubble: { flexShrink: 1, backgroundColor: "#fffdfa", borderColor: "#e9dfd3", borderWidth: 1, borderBottomLeftRadius: 5 },
  userText: { color: "#fffdfa", fontSize: 14, lineHeight: 21 },
  markdownText: { color: "#4a413a", fontSize: 14, lineHeight: 21, marginBottom: 7 },
  markdownStrong: { fontWeight: "700", color: "#3f3832" },
  markdownEmphasis: { fontStyle: "italic" },
  markdownInlineCode: { fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", color: "#86555a", backgroundColor: "#f7f0ed" },
  markdownListRow: { flexDirection: "row", alignItems: "flex-start", gap: 7 },
  markdownBullet: { color: "#a65f65", fontSize: 15, lineHeight: 20 },
  markdownQuote: { borderLeftWidth: 2, borderLeftColor: "#c98e91", paddingLeft: 10, color: "#74675d", fontStyle: "italic" },
  markdownCode: { backgroundColor: "#f5f0e9", borderRadius: 8, padding: 10, marginBottom: 8, color: "#51463d", fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", fontSize: 12 },
  typingBubble: { flexDirection: "row", alignItems: "center", gap: 8 },
  typingText: { color: "#82766d", fontSize: 12 },
  composerWrap: { flexDirection: "row", alignItems: "flex-end", gap: 9, marginHorizontal: 14, marginBottom: 8, padding: 8, backgroundColor: "#fffdfa", borderRadius: 22, borderWidth: 1, borderColor: "#e9dfd3" },
  composerInput: { flex: 1, maxHeight: 120, minHeight: 40, paddingHorizontal: 10, paddingTop: 10, paddingBottom: 8, color: "#3f3832", fontSize: 14, lineHeight: 20, textAlignVertical: "center" },
  sendButton: { width: 40, height: 40, borderRadius: 20, backgroundColor: "#a65f65", alignItems: "center", justifyContent: "center" },
  disabled: { opacity: 0.45 },
  lockedCard: { flexDirection: "row", alignItems: "center", gap: 9, backgroundColor: "#edf1eb", padding: 14, borderRadius: 14, marginTop: 14 },
  lockedText: { flex: 1, color: "#657569", fontSize: 12, lineHeight: 17 },
  paywall: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28 },
  paywallButton: { backgroundColor: "#a65f65", paddingVertical: 13, paddingHorizontal: 22, borderRadius: 14, marginTop: 18 },
  paywallButtonText: { color: "#fffdfa", fontWeight: "700", fontSize: 14 },
  disclaimer: { color: "#988d82", fontSize: 10, lineHeight: 15, textAlign: "center", marginTop: 14, paddingHorizontal: 8 },
});

export default AIHelpScreen;
