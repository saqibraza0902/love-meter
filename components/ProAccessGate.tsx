import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Ionicons from "react-native-vector-icons/Ionicons";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "@/navigation/router-compat";

export default function ProAccessGate({ feature }: { feature: string }) {
  const router = useRouter();
  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.content}>
        <View style={styles.icon}><Ionicons name="lock-closed" size={24} color="#a65f65" /></View>
        <Text style={styles.title}>{feature} is part of Pro</Text>
        <Text style={styles.copy}>Pro unlocks the Relationship Guide, period tracker, built-in quizzes, and image quizzes.</Text>
        <TouchableOpacity style={styles.button} onPress={() => router.push("/(tabs)/Settings/Payment")}>
          <Text style={styles.buttonText}>See Pro options</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f7f2eb" },
  content: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28 },
  icon: { width: 58, height: 58, borderRadius: 29, backgroundColor: "#f0dfdc", alignItems: "center", justifyContent: "center" },
  title: { color: "#3f3832", fontSize: 20, fontWeight: "700", textAlign: "center", marginTop: 16 },
  copy: { color: "#82766d", fontSize: 13, lineHeight: 19, textAlign: "center", marginTop: 8, maxWidth: 310 },
  button: { backgroundColor: "#a65f65", paddingVertical: 13, paddingHorizontal: 22, borderRadius: 14, marginTop: 19 },
  buttonText: { color: "#fffdfa", fontWeight: "700", fontSize: 14 },
});
