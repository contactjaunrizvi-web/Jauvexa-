import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { authAdmin, db, FieldValue } from "./firebase-admin.js";
import { createProjectPdf } from "./pdf.js";

const app = express();
const PORT = Number(process.env.PORT || 8080);
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || "http://localhost:5173";
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

app.use(helmet());
app.use(cors({
  origin(origin, callback) {
    if (!origin || origin === CLIENT_ORIGIN) return callback(null, true);
    return callback(new Error("Origin not allowed by CORS"));
  },
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"]
}));
app.use(express.json({ limit: "1mb" }));
app.use(rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false
}));

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "jauvexa-ai-server" });
});

async function requireUser(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const match = header.match(/^Bearer (.+)$/i);
    if (!match) return res.status(401).json({ error: "Please sign in to continue." });

    const decoded = await authAdmin.verifyIdToken(match[1]);
    req.user = decoded;

    const userRef = db.collection("users").doc(decoded.uid);
    const snap = await userRef.get();
    if (!snap.exists) {
      await userRef.set({
        uid: decoded.uid,
        email: decoded.email || "",
        displayName: decoded.name || "",
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
    } else {
      await userRef.set({
        email: decoded.email || "",
        displayName: decoded.name || "",
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
    }
    next();
  } catch (error) {
    console.error("Authentication error:", error.message);
    res.status(401).json({ error: "Your session is invalid or expired. Please sign in again." });
  }
}

function requireAdmin(req, res, next) {
  if (req.user?.admin !== true) {
    return res.status(403).json({ error: "Admin access required." });
  }
  next();
}

async function askGemini(prompt) {
  if (!GEMINI_API_KEY) {
    const error = new Error("Gemini API key is missing. Add GEMINI_API_KEY to server/.env and restart the backend.");
    error.status = 503;
    throw error;
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.65, maxOutputTokens: 8192 }
    })
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("Gemini API response:", response.status, data?.error?.message || "Unknown error");
    const error = new Error(data?.error?.message || "Gemini request failed. Check your API key, model access, and quota.");
    error.status = response.status === 429 ? 429 : 502;
    throw error;
  }

  const text = data?.candidates?.[0]?.content?.parts
    ?.map((part) => part.text || "")
    .join("\n")
    .trim();

  if (!text) {
    const error = new Error("Gemini returned an empty response. Please try again.");
    error.status = 502;
    throw error;
  }
  return text;
}

const chatSchema = z.object({
  message: z.string().trim().min(1).max(12000),
  chatId: z.string().optional()
});

app.get("/api/me", requireUser, async (req, res) => {
  const snap = await db.collection("users").doc(req.user.uid).get();
  res.json({
    uid: req.user.uid,
    email: req.user.email || "",
    displayName: req.user.name || "",
    admin: req.user.admin === true,
    createdAt: snap.get("createdAt")?.toDate?.()?.toISOString?.() || null
  });
});

app.post("/api/chat", requireUser, async (req, res, next) => {
  try {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Enter a message (maximum 12,000 characters)." });

    const { message, chatId } = parsed.data;
    const chats = db.collection("chats");
    let chatRef;

    if (chatId) {
      chatRef = chats.doc(chatId);
      const existing = await chatRef.get();
      if (!existing.exists || existing.get("ownerUid") !== req.user.uid) {
        return res.status(404).json({ error: "Conversation not found." });
      }
    } else {
      chatRef = chats.doc();
    }

    const previous = chatId ? (await chatRef.get()).get("messages") || [] : [];
    const recent = previous.slice(-12).map((m) => `${m.role === "assistant" ? "Assistant" : "User"}: ${m.text}`);
    const prompt = [
      "You are Jauvexa AI, a helpful, accurate assistant. Answer clearly and structure longer answers with headings and lists when useful.",
      ...recent,
      `User: ${message}`,
      "Assistant:"
    ].join("\n\n");

    const answer = await askGemini(prompt);
    const nowMessages = [
      ...previous,
      { role: "user", text: message, createdAt: new Date().toISOString() },
      { role: "assistant", text: answer, createdAt: new Date().toISOString() }
    ].slice(-40);

    const chatUpdate = {
      ownerUid: req.user.uid,
      messages: nowMessages,
      updatedAt: FieldValue.serverTimestamp()
    };
    if (!chatId) {
      chatUpdate.title = message.slice(0, 70);
      chatUpdate.createdAt = FieldValue.serverTimestamp();
    }
    await chatRef.set(chatUpdate, { merge: true });

    res.json({ chatId: chatRef.id, answer });
  } catch (error) {
    next(error);
  }
});

app.get("/api/chats", requireUser, async (req, res, next) => {
  try {
    const snap = await db.collection("chats")
      .where("ownerUid", "==", req.user.uid)
      .orderBy("updatedAt", "desc")
      .limit(50)
      .get();

    res.json({
      chats: snap.docs.map((doc) => ({
        id: doc.id,
        title: doc.get("title") || "Conversation",
        updatedAt: doc.get("updatedAt")?.toDate?.()?.toISOString?.() || null
      }))
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/chats/:id", requireUser, async (req, res, next) => {
  try {
    const snap = await db.collection("chats").doc(req.params.id).get();
    if (!snap.exists || snap.get("ownerUid") !== req.user.uid) {
      return res.status(404).json({ error: "Conversation not found." });
    }
    res.json({
      id: snap.id,
      title: snap.get("title") || "Conversation",
      messages: snap.get("messages") || []
    });
  } catch (error) {
    next(error);
  }
});

const projectSchema = z.object({
  topic: z.string().trim().min(3).max(300),
  level: z.enum(["school", "college"]),
  language: z.enum(["English", "Hindi", "Hinglish"]),
  studentName: z.string().max(100).optional().default(""),
  className: z.string().max(100).optional().default(""),
  institution: z.string().max(160).optional().default("")
});

app.post("/api/projects/generate", requireUser, async (req, res, next) => {
  try {
    const parsed = projectSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Please enter a valid project topic and details." });

    const input = parsed.data;
    const prompt = `Create a detailed, well-organized school/college project report.
Topic: ${input.topic}
Level: ${input.level}
Language: ${input.language}
Student: ${input.studentName || "Not specified"}
Class/course: ${input.className || "Not specified"}
Institution: ${input.institution || "Not specified"}

Include: title, abstract, introduction, objectives, detailed chapters, methodology or working, requirements/materials where relevant, examples or use cases, advantages, limitations, conclusion, and references/suggested sources.
Use clear headings and useful detail. Do not invent citations, URLs, or experimental results. If sources are not known, provide a suggested further-reading section without pretending they were consulted. Return plain text with headings.`;

    const content = await askGemini(prompt);
    const pdf = await createProjectPdf({ ...input, content });

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="Jauvexa-${Date.now()}.pdf"`);
    res.setHeader("Content-Length", pdf.length);
    res.send(pdf);
  } catch (error) {
    next(error);
  }
});

app.get("/api/admin/overview", requireUser, requireAdmin, async (_req, res, next) => {
  try {
    const usersSnap = await db.collection("users").orderBy("createdAt", "desc").limit(100).get();
    const users = await Promise.all(usersSnap.docs.map(async (doc) => {
      const authUser = await authAdmin.getUser(doc.id).catch(() => null);
      return {
        uid: doc.id,
        email: authUser?.email || doc.get("email") || "",
        displayName: authUser?.displayName || doc.get("displayName") || "",
        disabled: authUser?.disabled === true,
        createdAt: doc.get("createdAt")?.toDate?.()?.toISOString?.() || null
      };
    }));
    const totalUsers = (await authAdmin.listUsers(1000)).users.length;
    res.json({ totalUsers, users });
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/users/:uid/disable", requireUser, requireAdmin, async (req, res, next) => {
  try {
    if (req.params.uid === req.user.uid) {
      return res.status(400).json({ error: "You cannot disable your own admin account." });
    }
    await authAdmin.updateUser(req.params.uid, { disabled: true });
    res.json({ ok: true, message: "User disabled." });
  } catch (error) {
    next(error);
  }
});

app.post("/api/admin/users/:uid/enable", requireUser, requireAdmin, async (req, res, next) => {
  try {
    await authAdmin.updateUser(req.params.uid, { disabled: false });
    res.json({ ok: true, message: "User enabled." });
  } catch (error) {
    next(error);
  }
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.status || 500).json({
    error: err.status ? err.message : "An unexpected server error occurred. Check the backend logs."
  });
});

app.listen(PORT, () => {
  console.log(`Jauvexa AI backend listening on http://localhost:${PORT}`);
  console.log(`Allowed frontend origin: ${CLIENT_ORIGIN}`);
});
