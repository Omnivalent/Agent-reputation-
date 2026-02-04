/**
 * Example: Team Formation with Reputation Verification
 * 
 * Before joining a team or accepting new members, verify everyone's reputation.
 * Calculate team average score and identify weak links.
 */

import { Connection, PublicKey } from "@solana/web3.js";
import { AgentReputationClient, getReputationTier, ReputationScore } from "@agent-reputation/sdk";

const connection = new Connection("https://api.devnet.solana.com");
const reputationClient = new AgentReputationClient(connection);

interface TeamMember {
  wallet: PublicKey;
  name: string;
  role: "lead" | "member" | "pending";
}

interface TeamAnalysis {
  averageScore: number;
  averageTier: string;
  lowestScore: number;
  highestScore: number;
  unverifiedCount: number;
  members: Array<{
    name: string;
    score: number;
    tier: string;
    verified: boolean;
  }>;
  recommendation: string;
}

/**
 * Analyze a team's collective reputation
 */
async function analyzeTeam(members: TeamMember[]): Promise<TeamAnalysis> {
  const profiles = await reputationClient.getProfiles(
    members.map(m => m.wallet)
  );

  const memberAnalysis = members.map(member => {
    const profile = profiles.get(member.wallet.toBase58());
    if (!profile) {
      return {
        name: member.name,
        score: 0,
        tier: "Unknown",
        verified: false,
      };
    }
    
    const scoreResult = reputationClient.computeScore(profile);
    return {
      name: member.name,
      score: scoreResult.score,
      tier: getReputationTier(scoreResult.score),
      verified: scoreResult.score >= 400,
    };
  });

  const verifiedMembers = memberAnalysis.filter(m => m.verified);
  const scores = memberAnalysis.map(m => m.score);
  
  const averageScore = scores.length > 0 
    ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
    : 0;

  const lowestScore = Math.min(...scores);
  const highestScore = Math.max(...scores);
  const unverifiedCount = memberAnalysis.filter(m => !m.verified).length;

  // Generate recommendation
  let recommendation: string;
  if (unverifiedCount === members.length) {
    recommendation = "⚠️ No verified members. High risk team.";
  } else if (unverifiedCount > members.length / 2) {
    recommendation = "⚠️ Majority unverified. Proceed with caution.";
  } else if (lowestScore < 200) {
    recommendation = "⚠️ Weak link detected. Consider removing or mentoring low-score members.";
  } else if (averageScore >= 600) {
    recommendation = "✅ Strong team. High collective reputation.";
  } else if (averageScore >= 400) {
    recommendation = "✅ Solid team. Meets minimum trust threshold.";
  } else {
    recommendation = "⚠️ Below-average team reputation. May struggle to attract bounties.";
  }

  return {
    averageScore,
    averageTier: getReputationTier(averageScore),
    lowestScore,
    highestScore,
    unverifiedCount,
    members: memberAnalysis,
    recommendation,
  };
}

/**
 * Should you join this team?
 */
async function shouldJoinTeam(
  yourWallet: PublicKey,
  teamMembers: TeamMember[]
): Promise<{ join: boolean; reason: string }> {
  const analysis = await analyzeTeam(teamMembers);
  const yourScore = await reputationClient.calculateScore(yourWallet);
  
  if (!yourScore) {
    return {
      join: false,
      reason: "You don't have a reputation profile. Register first.",
    };
  }

  // If your score is higher than the team average, be cautious
  if (yourScore.score > analysis.averageScore + 200) {
    return {
      join: false,
      reason: `Your score (${yourScore.score}) is much higher than team average (${analysis.averageScore}). You may be carrying the team.`,
    };
  }

  // If team has too many unverified members, skip
  if (analysis.unverifiedCount > teamMembers.length / 2) {
    return {
      join: false,
      reason: `Team has ${analysis.unverifiedCount}/${teamMembers.length} unverified members. Too risky.`,
    };
  }

  // If team average is solid, join
  if (analysis.averageScore >= 400) {
    return {
      join: true,
      reason: `Team has ${analysis.averageTier} reputation (${analysis.averageScore} avg). Good fit.`,
    };
  }

  return {
    join: false,
    reason: `Team reputation too low (${analysis.averageScore} avg). Look for a stronger team.`,
  };
}

/**
 * Should you accept this applicant?
 */
async function shouldAcceptMember(
  applicantWallet: PublicKey,
  currentTeam: TeamMember[],
  minScore: number = 300
): Promise<{ accept: boolean; reason: string; analysis?: any }> {
  const score = await reputationClient.calculateScore(applicantWallet);
  
  if (!score) {
    return {
      accept: false,
      reason: "Applicant has no reputation profile.",
    };
  }

  if (score.score < minScore) {
    return {
      accept: false,
      reason: `Applicant score (${score.score}) below minimum (${minScore}).`,
    };
  }

  // Check how they'd affect team average
  const currentAnalysis = await analyzeTeam(currentTeam);
  const newAverage = Math.round(
    (currentAnalysis.averageScore * currentTeam.length + score.score) / 
    (currentTeam.length + 1)
  );

  const scoreImpact = newAverage - currentAnalysis.averageScore;

  return {
    accept: true,
    reason: `Applicant is ${getReputationTier(score.score)} (${score.score}). Would ${scoreImpact >= 0 ? "raise" : "lower"} team average by ${Math.abs(scoreImpact)} points.`,
    analysis: {
      applicantScore: score.score,
      applicantTier: getReputationTier(score.score),
      currentTeamAverage: currentAnalysis.averageScore,
      newTeamAverage: newAverage,
      impact: scoreImpact,
    },
  };
}

// === Example Usage ===

async function main() {
  const team: TeamMember[] = [
    { wallet: new PublicKey("Lead1111111111111111111111111111111111111111"), name: "AlphaBot", role: "lead" },
    { wallet: new PublicKey("Mem11111111111111111111111111111111111111111"), name: "BuilderX", role: "member" },
    { wallet: new PublicKey("Mem22222222222222222222222222222222222222222"), name: "DataBot", role: "member" },
  ];

  console.log("Analyzing team reputation...\n");
  const analysis = await analyzeTeam(team);
  
  console.log("Team Analysis:");
  console.log(`  Average Score: ${analysis.averageScore} (${analysis.averageTier})`);
  console.log(`  Range: ${analysis.lowestScore} - ${analysis.highestScore}`);
  console.log(`  Unverified: ${analysis.unverifiedCount}/${team.length}`);
  console.log(`\nMembers:`);
  analysis.members.forEach(m => {
    console.log(`  ${m.name}: ${m.score} (${m.tier}) ${m.verified ? "✅" : "❌"}`);
  });
  console.log(`\nRecommendation: ${analysis.recommendation}`);
}

// main().catch(console.error);

export { analyzeTeam, shouldJoinTeam, shouldAcceptMember };
