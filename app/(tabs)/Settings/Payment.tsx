import { useAppSelector } from "@/hooks/use-redux";
import { useToast } from "@/providers/toast-provider";
import { useRouter } from "@/navigation/router-compat";
import { supabase } from "@/utils/supabase";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, AppState, Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Ionicons from "react-native-vector-icons/Ionicons";
import { SafeAreaView } from "react-native-safe-area-context";

const PaymentScreen = () => {
  const router = useRouter();
  const { user } = useAppSelector((state) => state.user);
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [purchasing, setPurchasing] = useState(false);
  const [isPremium, setIsPremium] = useState(false);

  const refreshEntitlement = useCallback(async () => {
    if (!user?.id) return false;
    const { data, error } = await supabase.from("entitlements").select("active").eq("user_id", user.id).maybeSingle();
    if (error) throw error;
    const active = Boolean(data?.active);
    setIsPremium(active);
    return active;
  }, [user?.id]);

  useEffect(() => {
    let mounted = true;
    refreshEntitlement().catch((error: Error) => toast(error.message || "Purchase status couldn't be loaded.")).finally(() => { if (mounted) setLoading(false); });
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refreshEntitlement().catch(() => undefined);
    });
    return () => { mounted = false; subscription.remove(); };
  }, [refreshEntitlement, toast]);

  const purchase = async () => {
    if (!user?.id || purchasing) return;
    try {
      setPurchasing(true);
      const { data, error } = await supabase.functions.invoke("polar-checkout");
      if (error) {
        let message = error.message || "Checkout could not be created.";
        const response = (error as any).context;
        if (response && typeof response.json === "function") {
          try {
            const payload = await response.json();
            if (typeof payload?.error === "string") message = payload.error;
          } catch { /* Keep the function client's message if there is no JSON response. */ }
        }
        throw new Error(message);
      }
      if (!data?.url || typeof data.url !== "string") throw new Error("Checkout is not configured yet. Please try again later.");
      await Linking.openURL(data.url);
    } catch (error: any) {
      toast(error?.message || "Checkout could not be opened.");
    } finally { setPurchasing(false); }
  };

  const verifyPurchase = async () => {
    try {
      setLoading(true);
      if (await refreshEntitlement()) Alert.alert("Purchase confirmed", "Thank you for supporting Love Meter.");
      else toast("Your payment is still processing. Please check again in a moment.");
    } catch (error: any) { toast(error?.message || "Purchase status couldn't be checked."); }
    finally { setLoading(false); }
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <TouchableOpacity style={styles.backRow} onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={21} color="#554b43" /><Text style={styles.backText}>Settings</Text>
        </TouchableOpacity>
        <View style={styles.heroIcon}><Ionicons name="heart" size={27} color="#a65f65" /></View>
        <Text style={styles.title}>{isPremium ? "Thank you for your support" : "Support Love Meter"}</Text>
        <Text style={styles.subtitle}>Make a one-time purchase to support continued development. There are no recurring charges.</Text>

        <View style={styles.perksCard}>
          <Text style={styles.perksHeading}>Available to everyone</Text>
          <Perk icon="images-outline" title="Picture quizzes" detail="Add image choices to your couple quizzes for free." />
          <Perk icon="sparkles-outline" title="Relationship guide" detail="Get thoughtful ideas grounded in shared context, when both partners opt in." />
        </View>

        {isPremium ? <View style={styles.memberCard}>
          <Ionicons name="checkmark-circle" size={25} color="#5f806b" />
          <View style={{ flex: 1, marginLeft: 11 }}><Text style={styles.memberTitle}>Your support purchase is active</Text><Text style={styles.memberCopy}>All features are available to everyone.</Text></View>
        </View> : <>
          <View style={styles.planHeading}><Text style={styles.perksHeading}>One-time support</Text></View>
          <View style={styles.planCard}><Ionicons name="heart-outline" size={22} color="#a65f65" style={{ marginRight: 12 }} /><View style={{ flex: 1 }}><Text style={styles.planTitle}>Love Meter Pro</Text><Text style={styles.planSubtitle}>Pay once · no renewal</Text></View><Text style={styles.planPrice}>See price at checkout</Text></View>
          {loading ? <ActivityIndicator color="#a65f65" style={{ marginVertical: 18 }} /> : null}
          <TouchableOpacity style={[styles.subscribeButton, (loading || purchasing) && styles.disabledButton]} onPress={purchase} disabled={loading || purchasing}>
            {purchasing ? <ActivityIndicator color="#fff" /> : <Text style={styles.subscribeText}>Continue to secure checkout</Text>}
          </TouchableOpacity>
          <Text style={styles.renewalNote}>Secure checkout is provided by Polar. This is a one-time payment and will not renew.</Text>
        </>}

        <TouchableOpacity style={styles.restoreButton} onPress={verifyPurchase} disabled={loading}>
          <Text style={styles.restoreText}>Refresh purchase status</Text>
        </TouchableOpacity>
        <Text style={styles.legalText}>By continuing, you agree to the app’s Terms and Privacy Policy. AI relationship help is optional and requires both partners’ consent.</Text>
      </ScrollView>
    </SafeAreaView>
  );
};

const Perk = ({ icon, title, detail }: { icon: string; title: string; detail: string }) => (
  <View style={styles.perkRow}><View style={styles.perkIcon}><Ionicons name={icon} size={19} color="#6d8777" /></View><View style={{ flex: 1 }}><Text style={styles.perkTitle}>{title}</Text><Text style={styles.perkDetail}>{detail}</Text></View></View>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f7f2eb" },
  scroll: { paddingHorizontal: 22, paddingTop: 8, paddingBottom: 34 },
  backRow: { flexDirection: "row", alignItems: "center", gap: 7, paddingVertical: 8, alignSelf: "flex-start" },
  backText: { color: "#554b43", fontSize: 14, fontWeight: "600" },
  heroIcon: { width: 58, height: 58, borderRadius: 29, backgroundColor: "#f0dfdc", justifyContent: "center", alignItems: "center", alignSelf: "center", marginTop: 18 },
  title: { color: "#3f3832", fontSize: 25, fontWeight: "700", textAlign: "center", marginTop: 15 },
  subtitle: { color: "#82766d", fontSize: 14, lineHeight: 21, textAlign: "center", marginTop: 8, marginBottom: 22 },
  perksCard: { backgroundColor: "#fffdfa", borderRadius: 20, borderWidth: 1, borderColor: "#eee4d9", padding: 17, marginBottom: 22 },
  perksHeading: { color: "#4a413a", fontSize: 16, fontWeight: "700" },
  perkRow: { flexDirection: "row", alignItems: "center", marginTop: 16, gap: 11 },
  perkIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: "#e8eee7", justifyContent: "center", alignItems: "center" },
  perkTitle: { color: "#4a413a", fontWeight: "600", fontSize: 14 },
  perkDetail: { color: "#82766d", fontSize: 12, lineHeight: 17, marginTop: 2 },
  planHeading: { marginBottom: 10 },
  planCard: { backgroundColor: "#fffdfa", borderColor: "#e9dfd3", borderWidth: 1, borderRadius: 16, padding: 14, flexDirection: "row", alignItems: "center", marginBottom: 9 },
  planTitle: { color: "#4a413a", fontSize: 14, fontWeight: "700" },
  planSubtitle: { color: "#887d73", fontSize: 11, marginTop: 3 },
  planPrice: { color: "#493e37", fontSize: 12, fontWeight: "700" },
  subscribeButton: { minHeight: 50, borderRadius: 15, backgroundColor: "#a65f65", justifyContent: "center", alignItems: "center", marginTop: 10 },
  disabledButton: { opacity: 0.5 },
  subscribeText: { color: "#fffdfa", fontSize: 15, fontWeight: "700" },
  renewalNote: { color: "#8a7f75", fontSize: 10, textAlign: "center", lineHeight: 15, marginTop: 11 },
  restoreButton: { alignSelf: "center", paddingVertical: 15, paddingHorizontal: 18 },
  restoreText: { color: "#668071", fontSize: 13, fontWeight: "600" },
  legalText: { color: "#9a8e83", fontSize: 10, lineHeight: 15, textAlign: "center" },
  memberCard: { flexDirection: "row", alignItems: "center", backgroundColor: "#eaf0e9", borderRadius: 16, padding: 15, marginBottom: 10 },
  memberTitle: { color: "#48604f", fontWeight: "700", fontSize: 14 },
  memberCopy: { color: "#738274", fontSize: 12, marginTop: 3 },
});

export default PaymentScreen;
