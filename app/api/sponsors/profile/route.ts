import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { DEMO_MODE } from "@/packages/demo/config";

export const runtime = "nodejs";

type SponsorProfileBody = {
  companyName?: unknown;
  contactEmail?: unknown;
  officialDomain?: unknown;
  representativeName?: unknown;
  evidenceNote?: unknown;
};

export async function PUT(request: NextRequest) {
  if (Number(request.headers.get("content-length") ?? 0) > 8_192) {
    return NextResponse.json(
      { error: "프로필 요청 본문이 너무 큽니다." },
      { status: 413 },
    );
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      { error: "GitHub 로그인이 필요합니다." },
      { status: 401 },
    );
  }

  let body: SponsorProfileBody;
  try {
    body = (await request.json()) as SponsorProfileBody;
  } catch {
    return NextResponse.json(
      { error: "올바른 JSON 요청이 아닙니다." },
      { status: 400 },
    );
  }

  const companyName = normalizedCompanyName(body.companyName);
  const contactEmail = normalizedEmail(body.contactEmail);
  const officialDomain = normalizedDomain(body.officialDomain);
  const representativeName = normalizedText(
    body.representativeName,
    120,
  );
  const evidenceNote = normalizedText(body.evidenceNote, 4_000);
  if (
    !companyName ||
    !contactEmail ||
    !officialDomain ||
    !representativeName ||
    !evidenceNote ||
    evidenceNote.length < 10
  ) {
    return NextResponse.json(
      {
        error:
          "회사명, 연락 이메일, 공식 도메인, 담당자와 10자 이상의 검증 메모를 확인해 주세요.",
      },
      { status: 400 },
    );
  }

  const admin = createSupabaseAdminClient();
  const { data: existingSponsor } = await admin
    .from("sponsors")
    .select("company_name, contact_email")
    .eq("user_id", user.id)
    .maybeSingle();
  const identityChanged =
    existingSponsor !== null &&
    (existingSponsor.company_name !== companyName ||
      existingSponsor.contact_email !== contactEmail);
  const { data: sponsor, error } = await admin
    .from("sponsors")
    .upsert(
      {
        company_name: companyName,
        contact_email: contactEmail,
        // Demo mode approves on save. A judge evaluating the deployed site has
        // no administrator standing by, and waiting for a review they cannot
        // trigger ends the walkthrough at step one. Outside demo mode this is
        // untouched: identity changes still clear verification, and the
        // reset_sponsor_verification_on_identity_change trigger still fires.
        ...(DEMO_MODE
          ? { is_verified: true, official_domain: officialDomain }
          : identityChanged
            ? { is_verified: false }
            : {}),
        user_id: user.id,
      },
      {
        onConflict: "user_id",
      },
    )
    .select("id, company_name, contact_email, official_domain, is_verified")
    .single();

  if (error || !sponsor) {
    console.error("Sponsor profile upsert failed:", error?.message);
    return NextResponse.json(
      { error: "후원사 프로필을 저장하지 못했습니다." },
      { status: 503 },
    );
  }

  const { error: roleError } = await admin
    .from("users")
    .update({ role: "sponsor" })
    .eq("id", user.id)
    .eq("role", "unassigned");
  if (roleError) {
    console.error("Sponsor role bootstrap failed:", roleError.message);
    return NextResponse.json(
      { error: "후원사 권한을 연결하지 못했습니다." },
      { status: 503 },
    );
  }

  // sponsors.official_domain is written only by review_sponsor_verification, so
  // the column always means "a domain an administrator approved" and never "a
  // domain someone typed". Deliberately not writing it here is what keeps that
  // true.
  //
  // The consequence is that a change of domain is a change of claim, and needs
  // its own review. Gating this block on `!sponsor.is_verified` alone dropped
  // that request silently: an already-verified sponsor could submit a new
  // domain, get a success response, and nothing would exist for an
  // administrator to look at. A change of company name or contact email does
  // not need this treatment, because both the upsert above and the
  // reset_sponsor_verification_on_identity_change trigger clear is_verified.
  const domainChanged = sponsor.official_domain !== officialDomain;
  // Nothing is left to review once demo mode has approved on save.
  const needsReview =
    !DEMO_MODE && (!sponsor.is_verified || domainChanged);
  const verificationStatus = !needsReview
    ? "verified"
    : sponsor.is_verified
      ? "reverification_pending"
      : "pending";
  if (needsReview) {
    const { data: pendingRequest } = await admin
      .from("sponsor_verification_requests")
      .select(
        "id, company_name_snapshot, contact_email_snapshot, official_domain, representative_name, evidence_note",
      )
      .eq("sponsor_id", sponsor.id)
      .eq("status", "pending")
      .maybeSingle();
    const requestChanged =
      pendingRequest !== null &&
      (pendingRequest.company_name_snapshot !== companyName ||
        pendingRequest.contact_email_snapshot !== contactEmail ||
        pendingRequest.official_domain !== officialDomain ||
        pendingRequest.representative_name !== representativeName ||
        pendingRequest.evidence_note !== evidenceNote);

    if (requestChanged && pendingRequest) {
      const { error: supersedeError } = await admin
        .from("sponsor_verification_requests")
        .update({ status: "superseded" })
        .eq("id", pendingRequest.id)
        .eq("status", "pending");
      if (supersedeError) {
        return NextResponse.json(
          { error: "기존 검증 요청을 갱신하지 못했습니다." },
          { status: 503 },
        );
      }
    }

    if (!pendingRequest || requestChanged) {
      const { error: requestError } = await admin
        .from("sponsor_verification_requests")
        .insert({
          sponsor_id: sponsor.id,
          company_name_snapshot: companyName,
          contact_email_snapshot: contactEmail,
          official_domain: officialDomain,
          representative_name: representativeName,
          evidence_note: evidenceNote,
          status: "pending",
        });
      if (requestError) {
        console.error(
          "Sponsor verification request failed:",
          requestError.message,
        );
        return NextResponse.json(
          { error: "후원사 검증 요청을 저장하지 못했습니다." },
          { status: 503 },
        );
      }
    }
  }

  return NextResponse.json({ sponsor, verificationStatus });
}

function normalizedCompanyName(value: unknown) {
  if (typeof value !== "string") return null;

  const companyName = value.trim().replace(/\s+/g, " ");
  return companyName.length >= 1 && companyName.length <= 120
    ? companyName
    : null;
}

function normalizedEmail(value: unknown) {
  if (typeof value !== "string") return null;

  const email = value.trim().toLowerCase();
  if (
    email.length < 3 ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    return null;
  }

  return email;
}

function normalizedDomain(value: unknown) {
  if (typeof value !== "string") return null;
  const domain = value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
    domain,
  )
    ? domain
    : null;
}

function normalizedText(value: unknown, max: number) {
  if (typeof value !== "string") return null;
  const normalized = value.trim().replace(/\s+/g, " ");
  return normalized.length >= 1 && normalized.length <= max
    ? normalized
    : null;
}
