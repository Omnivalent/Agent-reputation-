import express from "express";
import cors from "cors";
import { Connection, PublicKey, Keypair } from "@solana/web3.js";
import {
  AgentReputationClient,
  getReputationTier,
  formatScoreBreakdown,
} from "@agent-reputation/sdk";

const app = express();
app.use(cors());
app.use(express.json());

// Initialize Solana connection
const RPC_URL = process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
const connection = new Connection(RPC_URL, "confirmed");
const client = new AgentReputationClient(connection);

// === Health Check ===

app.get("/health", (req, res) => {
  res.json({ status: "ok", rpc: RPC_URL });
});

// === Profile Endpoints ===

/**
 * GET /profile/:authority
 * Get agent profile by wallet address
 */
app.get("/profile/:authority", async (req, res) => {
  try {
    const authority = new PublicKey(req.params.authority);
    const profile = await client.getProfile(authority);

    if (!profile) {
      return res.status(404).json({ error: "Profile not found" });
    }

    const score = client.computeScore(profile);

    res.json({
      profile: {
        authority: profile.authority.toBase58(),
        agentId: profile.agentId,
        metadataUri: profile.metadataUri,
        tasksCompleted: Number(profile.tasksCompleted),
        tasksAbandoned: Number(profile.tasksAbandoned),
        attestationsReceived: Number(profile.attestationsReceived),
        attestationsGiven: Number(profile.attestationsGiven),
        firstActive: Number(profile.firstActive),
        lastActive: Number(profile.lastActive),
      },
      score: score.score,
      tier: getReputationTier(score.score),
      breakdown: score.breakdown,
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * GET /score/:authority
 * Get reputation score for an agent
 */
app.get("/score/:authority", async (req, res) => {
  try {
    const authority = new PublicKey(req.params.authority);
    const score = await client.calculateScore(authority);

    if (!score) {
      return res.status(404).json({ error: "Profile not found" });
    }

    res.json({
      authority: req.params.authority,
      score: score.score,
      tier: getReputationTier(score.score),
      breakdown: score.breakdown,
      completionRate:
        Number(score.profile.tasksCompleted) /
        Math.max(
          Number(score.profile.tasksCompleted) +
            Number(score.profile.tasksAbandoned),
          1
        ),
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * GET /leaderboard
 * Get top agents by reputation score
 */
app.get("/leaderboard", async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit as string) || 10, 100);
    const scores = await client.getLeaderboard(limit);

    res.json({
      leaderboard: scores.map((s, i) => ({
        rank: i + 1,
        authority: s.profile.authority.toBase58(),
        agentId: s.profile.agentId,
        score: s.score,
        tier: getReputationTier(s.score),
        tasksCompleted: Number(s.profile.tasksCompleted),
        attestationsReceived: Number(s.profile.attestationsReceived),
      })),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /attestation/:attester/:target
 * Get attestation between two agents
 */
app.get("/attestation/:attester/:target", async (req, res) => {
  try {
    const attester = new PublicKey(req.params.attester);
    const target = new PublicKey(req.params.target);
    const attestation = await client.getAttestation(attester, target);

    if (!attestation) {
      return res.status(404).json({ error: "Attestation not found" });
    }

    res.json({
      attester: attestation.attester.toBase58(),
      target: attestation.target.toBase58(),
      rating: attestation.rating,
      context: attestation.context,
      timestamp: Number(attestation.timestamp),
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// === Batch Endpoints ===

/**
 * POST /profiles
 * Get profiles for multiple authorities
 * Body: { authorities: ["pubkey1", "pubkey2", ...] }
 */
app.post("/profiles", async (req, res) => {
  try {
    const { authorities } = req.body;
    if (!Array.isArray(authorities)) {
      return res.status(400).json({ error: "authorities must be an array" });
    }

    const pubkeys = authorities.map((a: string) => new PublicKey(a));
    const profiles = await client.getProfiles(pubkeys);

    const result: Record<string, any> = {};
    for (const [key, profile] of profiles) {
      const score = client.computeScore(profile);
      result[key] = {
        agentId: profile.agentId,
        score: score.score,
        tier: getReputationTier(score.score),
        tasksCompleted: Number(profile.tasksCompleted),
        attestationsReceived: Number(profile.attestationsReceived),
      };
    }

    res.json({ profiles: result });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// === Verification Endpoint ===

/**
 * GET /verify/:authority
 * Quick verification - is this agent trustworthy?
 */
app.get("/verify/:authority", async (req, res) => {
  try {
    const authority = new PublicKey(req.params.authority);
    const score = await client.calculateScore(authority);

    if (!score) {
      return res.json({
        verified: false,
        exists: false,
        message: "No profile found for this agent",
      });
    }

    const tier = getReputationTier(score.score);
    const verified = score.score >= 400; // "Established" or higher
    const completionRate =
      Number(score.profile.tasksCompleted) /
      Math.max(
        Number(score.profile.tasksCompleted) +
          Number(score.profile.tasksAbandoned),
        1
      );

    res.json({
      verified,
      exists: true,
      score: score.score,
      tier,
      completionRate: Math.round(completionRate * 100),
      tasksCompleted: Number(score.profile.tasksCompleted),
      attestationsReceived: Number(score.profile.attestationsReceived),
      message: verified
        ? `Verified agent with ${tier} reputation`
        : `Unverified - score below threshold (${score.score}/400)`,
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// === Start Server ===

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Agent Reputation API running on port ${PORT}`);
  console.log(`RPC: ${RPC_URL}`);
});

export default app;
