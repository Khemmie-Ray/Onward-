# Onward

**Onward is a learning platform that explains hard topics in plain language, one short lesson a day. It starts with Web3.**

Some subjects shut people out before they've even begun: the jargon, the assumptions, the feeling that everyone else already knows. Onward takes those subjects and teaches them from zero, in bite-size interactive lessons anyone can follow, and rewards people for showing up.

Web3 is the first course, because it's where that gap hurts most. People meet crypto through a confusing wallet screen, a token they don't understand, or a scam. On Onward they learn it properly instead, with a daily game that trains them to spot scams and real rewards for learning. You don't need to know anything about crypto to start.

Live at **[onwardlearn.app](https://onwardlearn.app)**. Built on Celo, in the GoodDollar ecosystem, as part of GoodBuilders Season 5.

---

## Who it's for

- **Anyone who wants to learn something without the jargon.** Every lesson assumes you're starting from zero.
- **Web3 beginners** who want to understand how it all works, and new crypto users who need to recognise scams before they cost them money.
- **People everywhere.** Lessons use everyday examples that make sense globally, not just to people already inside a field.

## How it works

1. **Sign in with Google, email or a wallet.** Onward gives you a wallet the moment you log in. It's yours: Onward never holds your crypto, and you can export your keys at any time.
2. **Pick a course and learn one section a day.** Sections are interactive: multiple choice, match the pairs, sort into groups, put the steps in order, fill the gap, spot the scam, and a quick recap. One new section a day keeps it a habit instead of a cram.
3. **Collect a badge for every section you finish.** Badges are minted on-chain to your own wallet.
4. **Play Whack-a-Scam.** A 60-second daily game where you hit the scams and leave the real messages alone. Free rounds keep your streak going; staked rounds let you put G$ on the line for a bigger reward.
5. **Earn points and turn them into G$.** Lessons, games, quests, milestones and referrals all earn points. You convert them to G$ from your own wallet, within daily and weekly limits.
6. **Keep your streak.** Hitting 7, 14, 30 and 60 days pays G$. If life gets in the way, a streak freeze protects a missed day, and a restore brings a broken streak back. Both are paid in G$.
7. **Verify with GoodID.** One face check proves you're a unique human. It unlocks daily G$ UBI, a G$ welcome reward, and G$ payouts.

## What's inside

| Area                      | What it does                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Learn**                 | Courses made of modules, modules made of daily sections. Start any module you like; sections inside a module open one after another. |
| **Play**                  | Whack-a-Scam, with free and staked rounds and a daily scam family to learn from.                                                     |
| **Quests and milestones** | Three daily quests, a monthly quest, and one-time milestones you claim yourself.                                                     |
| **Streaks**               | Daily streak tracking, G$ streak rewards, freeze and restore.                                                                        |
| **Rewards**               | Points, a capped points-to-G$ claim, the G$ welcome reward and daily UBI.                                                            |
| **Referrals**             | Invite codes and links. Referral rewards only count once the person verifies and actually takes part.                                |
| **Partners**              | Private dashboards where onboarding partners see their own referrals: who joined, who verified, who's active.                        |
| **Leaderboards**          | Separate boards for quests and for the game.                                                                                         |
| **Wallet**                | Your balances, your address to receive funds, and key export.                                                                        |
| **Analytics**             | A public dashboard with numbers counted the same way as GoodDollar's builder reports.                                                |

## Courses

Onward is built for many courses, each taught the same way: plain language, one short section a day.

- **Web3** is live, with new modules added over time.
- More subjects will follow, starting with topics where plain-language teaching makes the biggest difference.

## What we care about

- **Plain language first, in every course.** If a beginner can't follow it, it gets rewritten.
- **Learners own their actions.** Claims, badges, streak rewards and the welcome reward are sent from the learner's own wallet, not ours. When someone is short on the network fee, Onward tops them up (within limits) so cost is never the reason they can't take part.
- **Rewards for real activity.** Verification, daily caps, quality referrals and anti-farming checks keep rewards going to real learners.
- **Content is separate from code.** Lessons live in the database, not in this repository, so content can improve without a code release.

---

## How it's built

| Layer               | Tools                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------- |
| App                 | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4                                    |
| Sign-in and wallets | Web3Auth (social login and external wallets), wagmi, viem, Sign-In with Ethereum through NextAuth |
| Data                | Supabase (Postgres), reached only from the server                                                 |
| Identity            | GoodID through GoodDollar's citizen SDK                                                           |
| Contracts           | Solidity 0.8.20, Foundry, OpenZeppelin upgradeable contracts (UUPS)                               |
| Network             | Celo mainnet                                                                                      |

### Contracts (Celo mainnet, UUPS proxies)

| Contract         | What it does                                                                       | Address                                      |
| ---------------- | ---------------------------------------------------------------------------------- | -------------------------------------------- |
| **OnwardClaims** | Points-to-G$ claims, the welcome reward, streak rewards, streak freeze and restore | `0xF66cFE1D3bF53a4Cc9Ced5e9B39945E3769A5c87` |
| **OnwardBadges** | Soulbound section badges                                                           | `0x5B6C4CC464fb14Ed2fa78090924186d5F057875B` |
| **WhackStake**   | Escrow for staked Whack-a-Scam rounds: stake back plus a bonus on a pass           | `0x09c44C654653187B480aBDdfdB48AbA11FB38765` |
| G$ token         | GoodDollar on Celo                                                                 | `0x62B8B11039FcfE5aB0C56E502b1C372A3d2a9c7A` |

## Repository layout

```
frontend/   The Next.js app: pages, API routes, hooks, components, migrations
contract/   Foundry project: contracts, upgrade scripts, tests
```

Inside `frontend/`: pages live in `app/`, API routes in `app/api/`, contract calls in `lib/onchain/`, server logic in `lib/server/`, and database migrations in `supabase/migrations/`.

## Running it locally

**App**

```bash
cd frontend
yarn
cp env.example .env.local   # fill in Supabase, contract addresses and keys
yarn dev                    # http://localhost:3000
```

Lesson content isn't in this repository; it's loaded into the database separately. Without it, the app runs but courses are empty.

**Contracts**

```bash
cd contract
forge install
forge build
forge test
```

## Links

- App: [onwardlearn.app](https://onwardlearn.app)
- GoodBuilders Season 5 project page: [flowstate.network/projects/175](https://flowstate.network/projects/175)

## Team

Built by [@Khemmie-Ray](https://github.com/Khemmie-Ray): product, design, frontend, smart contracts and content.
