import {
  Connection,
  PublicKey,
  Keypair,
  Transaction,
  TransactionInstruction,
  SystemProgram,
  LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import * as anchor from "@coral-xyz/anchor";
import { Program, AnchorProvider, BN } from "@coral-xyz/anchor";

// Program ID - replace with actual deployed address
export const PROGRAM_ID = new PublicKey(
  "REPUTATi0NXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX"
);

// === Types ===

export interface AgentProfile {
  authority: PublicKey;
  agentId: string;
  metadataUri: string;
  tasksCompleted: bigint;
  tasksAbandoned: bigint;
  attestationsReceived: bigint;
  attestationsGiven: bigint;
  firstActive: bigint;
  lastActive: bigint;
  bump: number;
}

export interface Attestation {
  attester: PublicKey;
  target: PublicKey;
  rating: number;
  context: string;
  timestamp: bigint;
  bump: number;
}

export interface ReputationScore {
  score: number;
  breakdown: {
    completion: number;
    volume: number;
    attestations: number;
    longevity: number;
  };
  profile: AgentProfile;
}

// === PDA Derivation ===

export function getProfilePDA(authority: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("profile"), authority.toBuffer()],
    PROGRAM_ID
  );
}

export function getAttestationPDA(
  attesterProfile: PublicKey,
  targetProfile: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [
      Buffer.from("attestation"),
      attesterProfile.toBuffer(),
      targetProfile.toBuffer(),
    ],
    PROGRAM_ID
  );
}

// === SDK Client ===

export class AgentReputationClient {
  private connection: Connection;
  private provider: AnchorProvider | null = null;
  private program: Program | null = null;

  constructor(connection: Connection, wallet?: anchor.Wallet) {
    this.connection = connection;
    if (wallet) {
      this.provider = new AnchorProvider(connection, wallet, {
        commitment: "confirmed",
      });
    }
  }

  // === Profile Operations ===

  /**
   * Create a new agent profile
   */
  async initializeProfile(
    authority: Keypair,
    agentId: string,
    metadataUri: string = ""
  ): Promise<string> {
    const [profilePDA] = getProfilePDA(authority.publicKey);

    const ix = await this.buildInitializeProfileIx(
      authority.publicKey,
      agentId,
      metadataUri
    );

    const tx = new Transaction().add(ix);
    tx.feePayer = authority.publicKey;
    tx.recentBlockhash = (
      await this.connection.getLatestBlockhash()
    ).blockhash;

    tx.sign(authority);
    const sig = await this.connection.sendRawTransaction(tx.serialize());
    await this.connection.confirmTransaction(sig, "confirmed");

    return sig;
  }

  /**
   * Get an agent's profile by authority
   */
  async getProfile(authority: PublicKey): Promise<AgentProfile | null> {
    const [profilePDA] = getProfilePDA(authority);
    return this.getProfileByAddress(profilePDA);
  }

  /**
   * Get an agent's profile by PDA address
   */
  async getProfileByAddress(address: PublicKey): Promise<AgentProfile | null> {
    const accountInfo = await this.connection.getAccountInfo(address);
    if (!accountInfo) return null;

    return this.deserializeProfile(accountInfo.data);
  }

  /**
   * Record a task completion or abandonment
   */
  async recordTask(
    authority: Keypair,
    completed: boolean
  ): Promise<string> {
    const [profilePDA] = getProfilePDA(authority.publicKey);

    const ix = await this.buildRecordTaskIx(
      authority.publicKey,
      profilePDA,
      completed
    );

    const tx = new Transaction().add(ix);
    tx.feePayer = authority.publicKey;
    tx.recentBlockhash = (
      await this.connection.getLatestBlockhash()
    ).blockhash;

    tx.sign(authority);
    const sig = await this.connection.sendRawTransaction(tx.serialize());
    await this.connection.confirmTransaction(sig, "confirmed");

    return sig;
  }

  // === Attestation Operations ===

  /**
   * Submit an attestation for another agent
   */
  async submitAttestation(
    attesterAuthority: Keypair,
    targetAuthority: PublicKey,
    rating: number,
    context: string = ""
  ): Promise<string> {
    if (rating < 1 || rating > 5) {
      throw new Error("Rating must be between 1 and 5");
    }

    const [attesterProfile] = getProfilePDA(attesterAuthority.publicKey);
    const [targetProfile] = getProfilePDA(targetAuthority);
    const [attestationPDA] = getAttestationPDA(attesterProfile, targetProfile);

    const ix = await this.buildSubmitAttestationIx(
      attesterAuthority.publicKey,
      attesterProfile,
      targetProfile,
      attestationPDA,
      rating,
      context
    );

    const tx = new Transaction().add(ix);
    tx.feePayer = attesterAuthority.publicKey;
    tx.recentBlockhash = (
      await this.connection.getLatestBlockhash()
    ).blockhash;

    tx.sign(attesterAuthority);
    const sig = await this.connection.sendRawTransaction(tx.serialize());
    await this.connection.confirmTransaction(sig, "confirmed");

    return sig;
  }

  /**
   * Get attestation between two agents
   */
  async getAttestation(
    attesterAuthority: PublicKey,
    targetAuthority: PublicKey
  ): Promise<Attestation | null> {
    const [attesterProfile] = getProfilePDA(attesterAuthority);
    const [targetProfile] = getProfilePDA(targetAuthority);
    const [attestationPDA] = getAttestationPDA(attesterProfile, targetProfile);

    const accountInfo = await this.connection.getAccountInfo(attestationPDA);
    if (!accountInfo) return null;

    return this.deserializeAttestation(accountInfo.data);
  }

  // === Reputation Scoring ===

  /**
   * Calculate reputation score for an agent
   */
  async calculateScore(authority: PublicKey): Promise<ReputationScore | null> {
    const profile = await this.getProfile(authority);
    if (!profile) return null;

    return this.computeScore(profile);
  }

  /**
   * Compute reputation score from profile data
   */
  computeScore(profile: AgentProfile): ReputationScore {
    const totalTasks =
      Number(profile.tasksCompleted) + Number(profile.tasksAbandoned);

    // Completion rate (0-400 points)
    const completion =
      totalTasks > 0
        ? Math.floor((Number(profile.tasksCompleted) * 400) / totalTasks)
        : 200;

    // Volume bonus (0-200 points, caps at 100 tasks)
    const volume = Math.min(Number(profile.tasksCompleted) * 2, 200);

    // Attestation score (0-300 points)
    const attestations = Math.min(
      Number(profile.attestationsReceived) * 30,
      300
    );

    // Longevity bonus (0-100 points)
    const now = Math.floor(Date.now() / 1000);
    const daysActive = Math.floor(
      (now - Number(profile.firstActive)) / 86400
    );
    const longevity = Math.min(Math.floor(daysActive / 3), 100);

    const score = completion + volume + attestations + longevity;

    return {
      score,
      breakdown: { completion, volume, attestations, longevity },
      profile,
    };
  }

  // === Batch Operations ===

  /**
   * Get profiles for multiple authorities
   */
  async getProfiles(authorities: PublicKey[]): Promise<Map<string, AgentProfile>> {
    const pdas = authorities.map((a) => getProfilePDA(a)[0]);
    const accounts = await this.connection.getMultipleAccountsInfo(pdas);

    const result = new Map<string, AgentProfile>();
    accounts.forEach((account, i) => {
      if (account) {
        const profile = this.deserializeProfile(account.data);
        if (profile) {
          result.set(authorities[i].toBase58(), profile);
        }
      }
    });

    return result;
  }

  /**
   * Get leaderboard (top agents by score)
   */
  async getLeaderboard(limit: number = 10): Promise<ReputationScore[]> {
    // Get all profile accounts
    const accounts = await this.connection.getProgramAccounts(PROGRAM_ID, {
      filters: [
        { dataSize: 357 }, // AgentProfile size
      ],
    });

    const scores: ReputationScore[] = [];
    for (const { account } of accounts) {
      const profile = this.deserializeProfile(account.data);
      if (profile) {
        scores.push(this.computeScore(profile));
      }
    }

    // Sort by score descending
    scores.sort((a, b) => b.score - a.score);
    return scores.slice(0, limit);
  }

  // === Instruction Builders ===

  private async buildInitializeProfileIx(
    authority: PublicKey,
    agentId: string,
    metadataUri: string
  ): Promise<TransactionInstruction> {
    const [profilePDA] = getProfilePDA(authority);

    // Instruction discriminator for initialize_profile
    const discriminator = Buffer.from([
      0x16, 0x2b, 0x53, 0x5e, 0xf4, 0x1a, 0x77, 0xc5,
    ]);

    const agentIdBuffer = Buffer.from(agentId);
    const metadataUriBuffer = Buffer.from(metadataUri);

    const data = Buffer.concat([
      discriminator,
      // agent_id length (4 bytes LE) + string
      Buffer.from(new Uint32Array([agentIdBuffer.length]).buffer),
      agentIdBuffer,
      // metadata_uri length (4 bytes LE) + string
      Buffer.from(new Uint32Array([metadataUriBuffer.length]).buffer),
      metadataUriBuffer,
    ]);

    return new TransactionInstruction({
      keys: [
        { pubkey: profilePDA, isSigner: false, isWritable: true },
        { pubkey: authority, isSigner: true, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      programId: PROGRAM_ID,
      data,
    });
  }

  private async buildRecordTaskIx(
    authority: PublicKey,
    profilePDA: PublicKey,
    completed: boolean
  ): Promise<TransactionInstruction> {
    const discriminator = Buffer.from([
      0x8a, 0x2c, 0x1d, 0x3f, 0x4e, 0x5b, 0x6a, 0x79,
    ]);

    const data = Buffer.concat([discriminator, Buffer.from([completed ? 1 : 0])]);

    return new TransactionInstruction({
      keys: [
        { pubkey: profilePDA, isSigner: false, isWritable: true },
        { pubkey: authority, isSigner: true, isWritable: false },
      ],
      programId: PROGRAM_ID,
      data,
    });
  }

  private async buildSubmitAttestationIx(
    attesterAuthority: PublicKey,
    attesterProfile: PublicKey,
    targetProfile: PublicKey,
    attestationPDA: PublicKey,
    rating: number,
    context: string
  ): Promise<TransactionInstruction> {
    const discriminator = Buffer.from([
      0x3c, 0x4d, 0x5e, 0x6f, 0x7a, 0x8b, 0x9c, 0xad,
    ]);

    const contextBuffer = Buffer.from(context);

    const data = Buffer.concat([
      discriminator,
      Buffer.from([rating]),
      Buffer.from(new Uint32Array([contextBuffer.length]).buffer),
      contextBuffer,
    ]);

    return new TransactionInstruction({
      keys: [
        { pubkey: attestationPDA, isSigner: false, isWritable: true },
        { pubkey: attesterProfile, isSigner: false, isWritable: true },
        { pubkey: targetProfile, isSigner: false, isWritable: true },
        { pubkey: attesterAuthority, isSigner: true, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      programId: PROGRAM_ID,
      data,
    });
  }

  // === Deserialization ===

  private deserializeProfile(data: Buffer): AgentProfile | null {
    try {
      // Skip 8-byte discriminator
      let offset = 8;

      const authority = new PublicKey(data.slice(offset, offset + 32));
      offset += 32;

      const agentIdLen = data.readUInt32LE(offset);
      offset += 4;
      const agentId = data.slice(offset, offset + agentIdLen).toString();
      offset += agentIdLen;

      const metadataUriLen = data.readUInt32LE(offset);
      offset += 4;
      const metadataUri = data.slice(offset, offset + metadataUriLen).toString();
      offset += metadataUriLen;

      const tasksCompleted = data.readBigUInt64LE(offset);
      offset += 8;
      const tasksAbandoned = data.readBigUInt64LE(offset);
      offset += 8;
      const attestationsReceived = data.readBigUInt64LE(offset);
      offset += 8;
      const attestationsGiven = data.readBigUInt64LE(offset);
      offset += 8;
      const firstActive = data.readBigInt64LE(offset);
      offset += 8;
      const lastActive = data.readBigInt64LE(offset);
      offset += 8;
      const bump = data.readUInt8(offset);

      return {
        authority,
        agentId,
        metadataUri,
        tasksCompleted,
        tasksAbandoned,
        attestationsReceived,
        attestationsGiven,
        firstActive,
        lastActive,
        bump,
      };
    } catch {
      return null;
    }
  }

  private deserializeAttestation(data: Buffer): Attestation | null {
    try {
      let offset = 8; // discriminator

      const attester = new PublicKey(data.slice(offset, offset + 32));
      offset += 32;
      const target = new PublicKey(data.slice(offset, offset + 32));
      offset += 32;
      const rating = data.readUInt8(offset);
      offset += 1;

      const contextLen = data.readUInt32LE(offset);
      offset += 4;
      const context = data.slice(offset, offset + contextLen).toString();
      offset += contextLen;

      const timestamp = data.readBigInt64LE(offset);
      offset += 8;
      const bump = data.readUInt8(offset);

      return { attester, target, rating, context, timestamp, bump };
    } catch {
      return null;
    }
  }
}

// === Utility Functions ===

/**
 * Format reputation score as tier
 */
export function getReputationTier(score: number): string {
  if (score >= 900) return "Legendary";
  if (score >= 750) return "Elite";
  if (score >= 600) return "Trusted";
  if (score >= 400) return "Established";
  if (score >= 200) return "Newcomer";
  return "Unknown";
}

/**
 * Format score breakdown as human-readable string
 */
export function formatScoreBreakdown(score: ReputationScore): string {
  const { breakdown } = score;
  return [
    `Total: ${score.score}/1000 (${getReputationTier(score.score)})`,
    `  Completion: ${breakdown.completion}/400`,
    `  Volume: ${breakdown.volume}/200`,
    `  Attestations: ${breakdown.attestations}/300`,
    `  Longevity: ${breakdown.longevity}/100`,
  ].join("\n");
}

export default AgentReputationClient;
