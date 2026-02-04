use anchor_lang::prelude::*;

declare_id!("REPUTATi0NXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX");

#[program]
pub mod agent_reputation {
    use super::*;

    /// Initialize a new agent profile
    pub fn initialize_profile(
        ctx: Context<InitializeProfile>,
        agent_id: String,
        metadata_uri: String,
    ) -> Result<()> {
        require!(agent_id.len() <= 64, ErrorCode::AgentIdTooLong);
        require!(metadata_uri.len() <= 200, ErrorCode::MetadataUriTooLong);

        let profile = &mut ctx.accounts.profile;
        profile.authority = ctx.accounts.authority.key();
        profile.agent_id = agent_id;
        profile.metadata_uri = metadata_uri;
        profile.tasks_completed = 0;
        profile.tasks_abandoned = 0;
        profile.attestations_received = 0;
        profile.attestations_given = 0;
        profile.first_active = Clock::get()?.unix_timestamp;
        profile.last_active = Clock::get()?.unix_timestamp;
        profile.bump = ctx.bumps.profile;

        emit!(ProfileCreated {
            profile: profile.key(),
            agent_id: profile.agent_id.clone(),
            authority: profile.authority,
        });

        Ok(())
    }

    /// Record task completion (self-reported, verified by attestations)
    pub fn record_task(
        ctx: Context<RecordTask>,
        completed: bool,
    ) -> Result<()> {
        let profile = &mut ctx.accounts.profile;
        
        if completed {
            profile.tasks_completed = profile.tasks_completed.saturating_add(1);
        } else {
            profile.tasks_abandoned = profile.tasks_abandoned.saturating_add(1);
        }
        
        profile.last_active = Clock::get()?.unix_timestamp;

        emit!(TaskRecorded {
            profile: profile.key(),
            completed,
            total_completed: profile.tasks_completed,
            total_abandoned: profile.tasks_abandoned,
        });

        Ok(())
    }

    /// Submit an attestation for another agent
    pub fn submit_attestation(
        ctx: Context<SubmitAttestation>,
        rating: u8,
        context: String,
    ) -> Result<()> {
        require!(rating >= 1 && rating <= 5, ErrorCode::InvalidRating);
        require!(context.len() <= 256, ErrorCode::ContextTooLong);
        require!(
            ctx.accounts.attester_profile.key() != ctx.accounts.target_profile.key(),
            ErrorCode::CannotAttestSelf
        );

        let attestation = &mut ctx.accounts.attestation;
        attestation.attester = ctx.accounts.attester_profile.key();
        attestation.target = ctx.accounts.target_profile.key();
        attestation.rating = rating;
        attestation.context = context;
        attestation.timestamp = Clock::get()?.unix_timestamp;
        attestation.bump = ctx.bumps.attestation;

        // Update attestation counts
        let attester = &mut ctx.accounts.attester_profile;
        attester.attestations_given = attester.attestations_given.saturating_add(1);
        attester.last_active = Clock::get()?.unix_timestamp;

        let target = &mut ctx.accounts.target_profile;
        target.attestations_received = target.attestations_received.saturating_add(1);

        emit!(AttestationSubmitted {
            attester: attestation.attester,
            target: attestation.target,
            rating,
        });

        Ok(())
    }

    /// Calculate reputation score (view function pattern)
    pub fn calculate_score(ctx: Context<CalculateScore>) -> Result<()> {
        let profile = &ctx.accounts.profile;
        let score = compute_reputation_score(profile);

        emit!(ScoreCalculated {
            profile: profile.key(),
            score,
            tasks_completed: profile.tasks_completed,
            tasks_abandoned: profile.tasks_abandoned,
            attestations_received: profile.attestations_received,
            time_active_days: (Clock::get()?.unix_timestamp - profile.first_active) / 86400,
        });

        Ok(())
    }
}

/// Compute reputation score (0-1000 scale)
fn compute_reputation_score(profile: &AgentProfile) -> u32 {
    let total_tasks = profile.tasks_completed + profile.tasks_abandoned;
    
    // Completion rate (0-400 points)
    let completion_score = if total_tasks > 0 {
        (profile.tasks_completed as u64 * 400 / total_tasks as u64) as u32
    } else {
        200 // Neutral for new agents
    };

    // Volume bonus (0-200 points, caps at 100 tasks)
    let volume_score = std::cmp::min(profile.tasks_completed as u32 * 2, 200);

    // Attestation score (0-300 points)
    let attestation_score = std::cmp::min(profile.attestations_received as u32 * 30, 300);

    // Longevity bonus (0-100 points, 10 points per month, caps at 10 months)
    let now = Clock::get().unwrap().unix_timestamp;
    let days_active = ((now - profile.first_active) / 86400) as u32;
    let longevity_score = std::cmp::min(days_active / 3, 100);

    completion_score + volume_score + attestation_score + longevity_score
}

// === Account Structures ===

#[account]
#[derive(Default)]
pub struct AgentProfile {
    /// Wallet that controls this profile
    pub authority: Pubkey,
    /// Human-readable agent identifier
    pub agent_id: String,
    /// Off-chain metadata (IPFS/Arweave URI)
    pub metadata_uri: String,
    /// Tasks successfully completed
    pub tasks_completed: u64,
    /// Tasks started but abandoned
    pub tasks_abandoned: u64,
    /// Attestations received from other agents
    pub attestations_received: u64,
    /// Attestations given to other agents
    pub attestations_given: u64,
    /// First activity timestamp
    pub first_active: i64,
    /// Last activity timestamp
    pub last_active: i64,
    /// PDA bump
    pub bump: u8,
}

impl AgentProfile {
    pub const LEN: usize = 8  // discriminator
        + 32  // authority
        + 4 + 64  // agent_id (String)
        + 4 + 200  // metadata_uri (String)
        + 8  // tasks_completed
        + 8  // tasks_abandoned
        + 8  // attestations_received
        + 8  // attestations_given
        + 8  // first_active
        + 8  // last_active
        + 1; // bump
}

#[account]
pub struct Attestation {
    /// Profile that gave the attestation
    pub attester: Pubkey,
    /// Profile receiving the attestation
    pub target: Pubkey,
    /// Rating (1-5)
    pub rating: u8,
    /// Context/reason for attestation
    pub context: String,
    /// When attestation was given
    pub timestamp: i64,
    /// PDA bump
    pub bump: u8,
}

impl Attestation {
    pub const LEN: usize = 8  // discriminator
        + 32  // attester
        + 32  // target
        + 1   // rating
        + 4 + 256  // context (String)
        + 8   // timestamp
        + 1;  // bump
}

// === Contexts ===

#[derive(Accounts)]
#[instruction(agent_id: String)]
pub struct InitializeProfile<'info> {
    #[account(
        init,
        payer = authority,
        space = AgentProfile::LEN,
        seeds = [b"profile", authority.key().as_ref()],
        bump
    )]
    pub profile: Account<'info, AgentProfile>,
    
    #[account(mut)]
    pub authority: Signer<'info>,
    
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RecordTask<'info> {
    #[account(
        mut,
        seeds = [b"profile", authority.key().as_ref()],
        bump = profile.bump,
        has_one = authority
    )]
    pub profile: Account<'info, AgentProfile>,
    
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct SubmitAttestation<'info> {
    #[account(
        init,
        payer = attester_authority,
        space = Attestation::LEN,
        seeds = [
            b"attestation",
            attester_profile.key().as_ref(),
            target_profile.key().as_ref()
        ],
        bump
    )]
    pub attestation: Account<'info, Attestation>,

    #[account(
        mut,
        seeds = [b"profile", attester_authority.key().as_ref()],
        bump = attester_profile.bump,
        has_one = authority @ ErrorCode::Unauthorized
    )]
    pub attester_profile: Account<'info, AgentProfile>,

    #[account(mut)]
    pub target_profile: Account<'info, AgentProfile>,

    #[account(mut)]
    pub attester_authority: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CalculateScore<'info> {
    pub profile: Account<'info, AgentProfile>,
}

// === Events ===

#[event]
pub struct ProfileCreated {
    pub profile: Pubkey,
    pub agent_id: String,
    pub authority: Pubkey,
}

#[event]
pub struct TaskRecorded {
    pub profile: Pubkey,
    pub completed: bool,
    pub total_completed: u64,
    pub total_abandoned: u64,
}

#[event]
pub struct AttestationSubmitted {
    pub attester: Pubkey,
    pub target: Pubkey,
    pub rating: u8,
}

#[event]
pub struct ScoreCalculated {
    pub profile: Pubkey,
    pub score: u32,
    pub tasks_completed: u64,
    pub tasks_abandoned: u64,
    pub attestations_received: u64,
    pub time_active_days: i64,
}

// === Errors ===

#[error_code]
pub enum ErrorCode {
    #[msg("Agent ID must be 64 characters or less")]
    AgentIdTooLong,
    #[msg("Metadata URI must be 200 characters or less")]
    MetadataUriTooLong,
    #[msg("Rating must be between 1 and 5")]
    InvalidRating,
    #[msg("Context must be 256 characters or less")]
    ContextTooLong,
    #[msg("Cannot attest to yourself")]
    CannotAttestSelf,
    #[msg("Unauthorized")]
    Unauthorized,
}
