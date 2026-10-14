/**
 * Demo mode.
 *
 * The deployed site is submitted as the demo: a judge opens it, signs in with
 * MetaMask, and must be able to walk the whole product without a funded GIWA
 * Sepolia wallet, a Dojang attestation, a GitHub OAuth app, or an administrator
 * standing by to approve them. Every one of those is a real gate in the product
 * and every one of them would end the evaluation.
 *
 * So in demo mode the gates that exist to keep strangers out are satisfied
 * automatically, and the escrow transactions are recorded rather than signed.
 * None of the production code is deleted -- each bypass is a branch on this
 * flag, so turning it off restores the real path exactly.
 *
 * What stays real:
 *   * MetaMask sign-in. It is a signature, costs nothing, and it is the
 *     product's identity story.
 *   * The deployed escrow. Its address and verified source are shown so the
 *     on-chain claim can be checked rather than taken on trust.
 *
 * Read as a literal `process.env.NEXT_PUBLIC_...` expression on purpose: Next.js
 * only inlines that exact form into the browser bundle, and a computed lookup
 * silently yields undefined on the client.
 */
export const DEMO_MODE =
  process.env.NEXT_PUBLIC_GIDAN_DEMO_MODE?.trim() === "true";

/** Shown wherever demo-provisioned data would otherwise read as earned. */
export const DEMO_BADGE_LABEL = "데모 모드";

export const DEMO_NOTICE =
  "심사용 데모입니다. 신원 확인과 자격 검토는 자동으로 통과 처리되고, 예치와 정산은 기록만 남습니다. 컨트랙트는 GIWA Sepolia에 실제로 배포되어 있습니다.";
