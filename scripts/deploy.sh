#!/bin/bash
# Deploy Agent Reputation Protocol to Solana Devnet
# Run this after installing dependencies:
#   sudo apt install -y build-essential pkg-config libssl-dev

set -e

echo "🚀 Agent Reputation Protocol - Deployment Script"
echo "================================================"

# Source environment
source ~/.cargo/env 2>/dev/null || true
export PATH="/home/medici/.local/share/solana/install/active_release/bin:$PATH"

# Check prerequisites
echo "Checking prerequisites..."

if ! command -v solana &> /dev/null; then
    echo "❌ Solana CLI not found. Installing..."
    sh -c "$(curl -sSfL https://release.anza.xyz/stable/install)"
    export PATH="/home/medici/.local/share/solana/install/active_release/bin:$PATH"
fi

if ! command -v anchor &> /dev/null; then
    echo "❌ Anchor not found. Installing..."
    cargo install --git https://github.com/coral-xyz/anchor avm --force
    avm install latest
    avm use latest
fi

echo "✅ Solana: $(solana --version)"
echo "✅ Anchor: $(anchor --version)"

# Configure for devnet
echo ""
echo "Configuring for devnet..."
solana config set --url devnet

# Check keypair
if [ ! -f ~/.config/solana/id.json ]; then
    echo "Creating new keypair..."
    solana-keygen new --no-bip39-passphrase -o ~/.config/solana/id.json
fi

PUBKEY=$(solana address)
echo "Deployer: $PUBKEY"

# Check balance
BALANCE=$(solana balance | cut -d' ' -f1)
echo "Balance: $BALANCE SOL"

if (( $(echo "$BALANCE < 1" | bc -l) )); then
    echo "Requesting airdrop..."
    solana airdrop 2 || echo "Airdrop failed - try https://faucet.solana.com"
fi

# Build
echo ""
echo "Building program..."
cd "$(dirname "$0")/.."
anchor build

# Get program ID
PROGRAM_ID=$(solana-keygen pubkey target/deploy/agent_reputation-keypair.json)
echo "Program ID: $PROGRAM_ID"

# Update program ID in files
echo "Updating program ID in source files..."
sed -i "s/REPUTATi0NXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX/$PROGRAM_ID/g" programs/agent-reputation/src/lib.rs
sed -i "s/REPUTATi0NXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX/$PROGRAM_ID/g" Anchor.toml
sed -i "s/REPUTATi0NXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX/$PROGRAM_ID/g" sdk/src/index.ts

# Rebuild with correct ID
anchor build

# Deploy
echo ""
echo "Deploying to devnet..."
anchor deploy --provider.cluster devnet

echo ""
echo "================================================"
echo "✅ Deployment complete!"
echo "Program ID: $PROGRAM_ID"
echo ""
echo "Next steps:"
echo "1. Update README.md with program ID"
echo "2. Build SDK: cd sdk && npm install && npm run build"
echo "3. Test: cd .. && anchor test"
echo "================================================"
