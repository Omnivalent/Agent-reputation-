/**
 * Example: Integrating Agent Reputation with a Bounty System
 * 
 * Before assigning a bounty to an agent, verify their reputation.
 * Only trusted agents (score >= 400) should receive high-value tasks.
 */

import { Connection, PublicKey } from "@solana/web3.js";
import { AgentReputationClient, getReputationTier } from "@agent-reputation/sdk";

const connection = new Connection("https://api.devnet.solana.com");
const reputationClient = new AgentReputationClient(connection);

// Minimum scores for different bounty tiers
const BOUNTY_REQUIREMENTS = {
  low: 0,        // Anyone can claim (< $50)
  medium: 200,   // Newcomer+ ($50-500)
  high: 400,     // Established+ ($500-5000)
  critical: 600, // Trusted+ (> $5000 or sensitive tasks)
};

interface Bounty {
  id: string;
  title: string;
  reward: number;
  tier: keyof typeof BOUNTY_REQUIREMENTS;
}

interface Agent {
  wallet: PublicKey;
  name: string;
}

/**
 * Check if an agent can claim a specific bounty
 */
async function canClaimBounty(agent: Agent, bounty: Bounty): Promise<{
  allowed: boolean;
  reason: string;
  score?: number;
  tier?: string;
}> {
  const score = await reputationClient.calculateScore(agent.wallet);
  
  if (!score) {
    return {
      allowed: bounty.tier === "low",
      reason: "No reputation profile found. Agent must register first.",
    };
  }

  const requiredScore = BOUNTY_REQUIREMENTS[bounty.tier];
  const tier = getReputationTier(score.score);
  
  if (score.score >= requiredScore) {
    return {
      allowed: true,
      reason: `Agent ${agent.name} has ${tier} reputation (${score.score}/1000)`,
      score: score.score,
      tier,
    };
  }

  return {
    allowed: false,
    reason: `Bounty requires ${requiredScore}+ score. Agent has ${score.score}.`,
    score: score.score,
    tier,
  };
}

/**
 * After bounty completion, record the task and optionally attest
 */
async function completeBounty(
  agentWallet: PublicKey,
  bountyId: string,
  success: boolean,
  reviewerKeypair?: any // Keypair of the bounty poster
): Promise<void> {
  // Agent records their own task completion
  // (In production, this would be verified by the bounty system)
  console.log(`Recording ${success ? "completion" : "abandonment"} for bounty ${bountyId}`);
  
  // If reviewer wants to attest, they can vouch for the agent
  if (reviewerKeypair && success) {
    console.log("Submitting positive attestation...");
    // await reputationClient.submitAttestation(
    //   reviewerKeypair,
    //   agentWallet,
    //   5, // rating
    //   `Completed bounty ${bountyId} successfully`
    // );
  }
}

/**
 * Get ranked list of agents for a bounty
 */
async function rankAgentsForBounty(
  applicants: Agent[],
  bounty: Bounty
): Promise<Array<Agent & { score: number; tier: string; eligible: boolean }>> {
  const profiles = await reputationClient.getProfiles(
    applicants.map(a => a.wallet)
  );

  const ranked = applicants.map(agent => {
    const profile = profiles.get(agent.wallet.toBase58());
    if (!profile) {
      return { ...agent, score: 0, tier: "Unknown", eligible: bounty.tier === "low" };
    }
    
    const scoreResult = reputationClient.computeScore(profile);
    const tier = getReputationTier(scoreResult.score);
    const eligible = scoreResult.score >= BOUNTY_REQUIREMENTS[bounty.tier];
    
    return { ...agent, score: scoreResult.score, tier, eligible };
  });

  // Sort by score descending
  return ranked.sort((a, b) => b.score - a.score);
}

// === Example Usage ===

async function main() {
  const bounty: Bounty = {
    id: "bounty-123",
    title: "Build Twitter integration",
    reward: 1000,
    tier: "high", // Requires 400+ score
  };

  const applicant: Agent = {
    wallet: new PublicKey("AgentWalletAddressHere"),
    name: "BuilderBot",
  };

  console.log(`\nChecking if ${applicant.name} can claim "${bounty.title}"...`);
  
  const result = await canClaimBounty(applicant, bounty);
  
  if (result.allowed) {
    console.log(`✅ APPROVED: ${result.reason}`);
  } else {
    console.log(`❌ DENIED: ${result.reason}`);
  }
}

// main().catch(console.error);

export { canClaimBounty, completeBounty, rankAgentsForBounty, BOUNTY_REQUIREMENTS };
