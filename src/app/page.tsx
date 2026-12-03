"use client";

import React, { useState, useEffect } from "react";
import { useAuth } from "@/lib/authContext";
import { db } from "@/lib/firebase";
import {
  collection,
  query,
  orderBy,
  onSnapshot,
  addDoc,
  deleteDoc,
  setDoc,
  updateDoc,
  doc,
} from "firebase/firestore";
import { Topic, DailyLog, KPIStats } from "@/types";
import { calculateKPIs } from "@/lib/streaks";
import { seedInitialData, DEFAULT_TOPICS } from "@/lib/seedData";

import Navbar from "@/components/Navbar";
import KpiCards from "@/components/KpiCards";
import ActivityHeatmap from "@/components/ActivityHeatmap";
import TopicProgressGrid from "@/components/TopicProgressGrid";
import QuestionSelectorModal from "@/components/QuestionSelectorModal";
import RecentLogsList from "@/components/RecentLogsList";
import AuthScreen from "@/components/AuthScreen";
import { Zap } from "lucide-react";

export default function DashboardPage() {
  const { user, loading: authLoading, isAuthorized } = useAuth();

  const [topics, setTopics] = useState<Topic[]>([]);
  const [logs, setLogs] = useState<DailyLog[]>([]);
  const [loadingData, setLoadingData] = useState(true);

  const [isLogModalOpen, setIsLogModalOpen] = useState(false);
  const [selectedTopicForLog, setSelectedTopicForLog] = useState<Topic | null>(null);
  const [seedNotice, setSeedNotice] = useState<string | null>(null);

  const [permissionError, setPermissionError] = useState<string | null>(null);

  // Real-time Firestore Listeners
  useEffect(() => {
    if (!user || !isAuthorized) {
      setLoadingData(false);
      return;
    }

    setLoadingData(true);
    setPermissionError(null);

    // 1. Listen to Topics
    const topicsRef = collection(db, "topics");
    const obsoleteTopicIds = new Set(["sql-practice", "sql_practice"]);

    const unsubscribeTopics = onSnapshot(
      topicsRef,
      (snapshot) => {
        const topicList: Topic[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as Topic;
          const isObsolete =
            obsoleteTopicIds.has(docSnap.id) ||
            obsoleteTopicIds.has(data?.id) ||
            docSnap.id.toLowerCase().includes("sql-practice") ||
            docSnap.id.toLowerCase().includes("sql_practice") ||
            (data?.name && (
              data.name.toLowerCase().includes("sql practice") ||
              data.name.toLowerCase().includes("leetcode sql")
            ));

          if (isObsolete) {
            // Self-healing: auto-delete obsolete legacy topic from Firestore
            deleteDoc(doc(db, "topics", docSnap.id)).catch(console.error);
            return;
          }

          // Auto-migrate SQL target to 70 if it was still at the old 40
          if (docSnap.id === "sql" && data.target === 40) {
            setDoc(doc(db, "topics", "sql"), { target: 70 }, { merge: true }).catch(console.error);
            data.target = 70;
          }

          // Auto-sync JavaScript target to 73 after splitting out JS Array & String Practice
          if (docSnap.id === "javascript" && data.target !== 73) {
            setDoc(doc(db, "topics", "javascript"), { target: 73 }, { merge: true }).catch(console.error);
            data.target = 73;
          }

          // Auto-sync NodeJS (66 Qs + 24 Labs = 90) and React (75 Qs + 20 Labs = 95)
          if (docSnap.id === "nodejs" && data.target < 90) {
            setDoc(doc(db, "topics", "nodejs"), { target: 90 }, { merge: true }).catch(console.error);
            data.target = 90;
          }
          if (docSnap.id === "react" && data.target < 95) {
            setDoc(doc(db, "topics", "react"), { target: 95 }, { merge: true }).catch(console.error);
            data.target = 95;
          }

          topicList.push({ ...data, id: docSnap.id });
        });

        if (topicList.length > 0 && !topicList.some((t) => t.id === "js-array-string-practice")) {
          const jsPracticeTopic = DEFAULT_TOPICS.find((t) => t.id === "js-array-string-practice");
          if (jsPracticeTopic) {
            setDoc(doc(db, "topics", jsPracticeTopic.id), jsPracticeTopic).catch(console.error);
            topicList.push(jsPracticeTopic);
          }
        }

        setTopics(topicList.length > 0 ? topicList : DEFAULT_TOPICS);
      },
      (error) => {
        console.error("Firestore topics listener error:", error);
        if (error.code === "permission-denied") {
          setPermissionError(
            "Firestore Security Rules are currently blocking reads. In your Firebase Console, go to Firestore Database → Rules and set rules to allow access."
          );
        }
      }
    );

    // 2. Listen to Daily Logs
    const logsRef = collection(db, "daily_logs");
    const logsQuery = query(logsRef, orderBy("date", "desc"));
    const unsubscribeLogs = onSnapshot(
      logsQuery,
      (snapshot) => {
        const logList: DailyLog[] = [];
        snapshot.forEach((docSnap) => {
          const logData = docSnap.data() as DailyLog;
          const isLegacySqlPractice =
            logData.topicId === "sql-practice" ||
            logData.topicId === "sql_practice" ||
            (logData.topicName && (
              logData.topicName.toLowerCase().includes("sql practice") ||
              logData.topicName.toLowerCase().includes("leetcode sql")
            ));

          if (isLegacySqlPractice) {
            updateDoc(doc(db, "daily_logs", docSnap.id), {
              topicId: "sql",
              topicName: "SQL",
            }).catch(console.error);
            logData.topicId = "sql";
            logData.topicName = "SQL";
          }

          logList.push({ ...logData, id: docSnap.id });
        });
        setLogs(logList);
        setLoadingData(false);
      },
      (error) => {
        console.error("Firestore logs listener error:", error);
        if (error.code === "permission-denied") {
          setPermissionError(
            "Firestore Security Rules are currently blocking reads. In your Firebase Console, go to Firestore Database → Rules and set rules to allow access."
          );
        }
        setLoadingData(false);
      }
    );

    return () => {
      unsubscribeTopics();
      unsubscribeLogs();
    };
  }, [user, isAuthorized]);

  // Calculate KPIs
  const kpiStats: KPIStats = calculateKPIs(logs);

  // Action: Delete Log
  const handleDeleteLog = async (id: string) => {
    if (confirm("Are you sure you want to delete this log entry?")) {
      try {
        await deleteDoc(doc(db, "daily_logs", id));
      } catch (error) {
        console.error("Failed to delete log:", error);
      }
    }
  };

  // Action: Update Topic Target
  const handleUpdateTopicTarget = async (topicId: string, newTarget: number) => {
    try {
      const existing = topics.find((t) => t.id === topicId) || DEFAULT_TOPICS.find((t) => t.id === topicId);
      await setDoc(
        doc(db, "topics", topicId),
        {
          ...(existing || {}),
          target: newTarget,
        },
        { merge: true }
      );
    } catch (error) {
      console.error("Failed to update target:", error);
    }
  };

  // Action: Seed / Sync Data from Excel
  const handleSeedData = async () => {
    setSeedNotice("Syncing initial topics and Excel historical sessions to Firestore...");
    try {
      const res = await seedInitialData(db);
      setSeedNotice(
        `Sync completed! Seeded ${res.topicsSeeded} topics and ${res.logsSeeded} historical entries.`
      );
      setTimeout(() => setSeedNotice(null), 5000);
    } catch (error: any) {
      console.error("Seeding error:", error);
      setSeedNotice(`Sync error: ${error.message || "Unknown error"}`);
    }
  };

  // Handle open modal for specific topic
  const handleQuickLogTopic = (t: Topic) => {
    setSelectedTopicForLog(t);
    setIsLogModalOpen(true);
  };

  // 1. Loading State
  if (authLoading) {
    return (
      <div style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: "1rem",
        color: "var(--text-muted)",
      }}>
        <div style={{
          width: "2.5rem",
          height: "2.5rem",
          border: "3px solid rgba(255,255,255,0.1)",
          borderTopColor: "var(--accent-primary)",
          borderRadius: "50%",
          animation: "spin 0.8s linear infinite",
        }} />
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
        <span>Checking authentication...</span>
      </div>
    );
  }

  // 2. Auth Guard
  if (!user || !isAuthorized) {
    return <AuthScreen />;
  }

  return (
    <div style={{ minHeight: "100vh", paddingBottom: "3rem" }}>
      {/* Sticky Navbar */}
      <Navbar
        onOpenLogModal={() => {
          setSelectedTopicForLog(null);
          setIsLogModalOpen(true);
        }}
        onSeedData={handleSeedData}
        streak={kpiStats.currentStreak}
      />

      <main className="container" style={{ marginTop: "1.75rem" }}>
        {/* Permission Denied Guide Banner */}
        {permissionError && (
          <div style={{
            background: "rgba(239, 68, 68, 0.12)",
            border: "1px solid rgba(239, 68, 68, 0.35)",
            borderRadius: "var(--radius-md)",
            padding: "1rem 1.25rem",
            marginBottom: "1.5rem",
            color: "#fca5a5",
            fontSize: "0.875rem",
            lineHeight: 1.5,
          }}>
            <strong style={{ display: "block", color: "#fff", marginBottom: "0.25rem" }}>
              ⚠️ Firestore Access Blocked (Security Rules)
            </strong>
            <p style={{ margin: "0 0 0.5rem" }}>
              Your Firebase security rules are currently denying read/write operations to this authorized account.
            </p>
            <pre style={{
              background: "rgba(0,0,0,0.4)",
              padding: "0.5rem 0.75rem",
              borderRadius: "4px",
              fontFamily: "var(--font-mono)",
              fontSize: "0.8rem",
              color: "#e2e8f0",
              overflowX: "auto",
            }}>
{`// Firebase Console -> Firestore Database -> Rules
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if request.auth != null;
    }
  }
}`}
            </pre>
          </div>
        )}

        {/* Seed Notification Banner */}
        {seedNotice && (
          <div style={{
            background: "rgba(99, 102, 241, 0.15)",
            border: "1px solid rgba(99, 102, 241, 0.3)",
            color: "#fff",
            padding: "0.75rem 1.25rem",
            borderRadius: "var(--radius-md)",
            fontSize: "0.85rem",
            marginBottom: "1.5rem",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
              <Zap size={14} /> {seedNotice}
            </span>
            <button
              onClick={() => setSeedNotice(null)}
              style={{ color: "var(--text-muted)", fontWeight: 700 }}
            >
              ✕
            </button>
          </div>
        )}

        {/* 1. Hero KPI Cards */}
        <KpiCards stats={kpiStats} />

        {/* 2. Contribution Activity Heatmap */}
        <ActivityHeatmap logs={logs} />

        {/* 3. Topic Progress & Syllabus Goals Grid */}
        <TopicProgressGrid
          topics={topics}
          logs={logs}
          onQuickLogTopic={handleQuickLogTopic}
          onUpdateTopicTarget={handleUpdateTopicTarget}
        />

        {/* 4. Filterable Log History Table */}
        <RecentLogsList
          logs={logs}
          topics={topics}
          onDeleteLog={handleDeleteLog}
        />
      </main>

      {/* Question Selector Modal Dialog */}
      <QuestionSelectorModal
        isOpen={isLogModalOpen}
        onClose={() => setIsLogModalOpen(false)}
        initialSubjectId={selectedTopicForLog?.id}
      />
    </div>
  );
}
