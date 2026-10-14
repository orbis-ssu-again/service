import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const ALLOWED_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "text/plain",
]);

export async function POST(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  }

  const form = await request.formData();
  const agreementId = String(form.get("agreementId") ?? "");
  const file = form.get("attachment");
  if (!/^[0-9a-f-]{36}$/i.test(agreementId)) {
    return NextResponse.json(
      { error: "agreement 식별자가 올바르지 않습니다." },
      { status: 400 },
    );
  }
  if (
    !(file instanceof File) ||
    !ALLOWED_TYPES.has(file.type) ||
    file.size <= 0 ||
    file.size > 20 * 1024 * 1024
  ) {
    return NextResponse.json(
      { error: "20MB 이하 PDF, JPG, PNG 또는 TXT 파일을 선택해 주세요." },
      { status: 400 },
    );
  }

  const admin = createSupabaseAdminClient();
  const { data: agreement } = await admin
    .from("agreements")
    .select(
      "id, state, canonical_listing, sponsor_id, sponsors!inner(user_id)",
    )
    .eq("id", agreementId)
    .eq("source_type", "direct_offer")
    .maybeSingle();
  const sponsorUserId = (
    agreement as unknown as { sponsors?: { user_id?: string } } | null
  )?.sponsors?.user_id;
  if (!agreement || sponsorUserId !== user.id) {
    return NextResponse.json(
      { error: "해당 agreement 첨부 권한이 없습니다." },
      { status: 403 },
    );
  }
  if (!["draft", "funding_submitted"].includes(agreement.state)) {
    return NextResponse.json(
      { error: "예치가 확정된 agreement에는 첨부파일을 추가할 수 없습니다." },
      { status: 409 },
    );
  }

  const fileName = normalizedFileName(file.name);
  if (!fileName) {
    return NextResponse.json(
      { error: "첨부파일 이름이 올바르지 않습니다." },
      { status: 400 },
    );
  }
  const contentSha256 = await sha256(file);
  const manifest = canonicalAttachmentManifest(agreement.canonical_listing);
  const expectedAttachment = manifest.find(
    (attachment) =>
      attachment.contentSha256 === contentSha256 &&
      attachment.contentType === file.type &&
      attachment.fileName === fileName &&
      attachment.fileSize === String(file.size),
  );
  if (!expectedAttachment) {
    return NextResponse.json(
      {
        error:
          "이 파일은 agreement 생성 시 listingTermsHash에 결합된 첨부파일과 일치하지 않습니다.",
      },
      { status: 409 },
    );
  }

  const { data: existingAttachment } = await admin
    .from("agreement_offer_attachments")
    .select("storage_path")
    .eq("agreement_id", agreementId)
    .eq("content_sha256", contentSha256)
    .maybeSingle();
  if (existingAttachment) {
    return NextResponse.json(
      { storagePath: existingAttachment.storage_path, alreadyUploaded: true },
      { status: 200 },
    );
  }

  const extension =
    fileName.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") ||
    "bin";
  const storagePath = `${user.id}/${agreementId}/${crypto.randomUUID()}.${extension}`;
  const { error: uploadError } = await admin.storage
    .from("agreement-offer-attachments")
    .upload(storagePath, file, {
      cacheControl: "0",
      contentType: file.type,
      upsert: false,
    });
  if (uploadError) {
    return NextResponse.json(
      { error: "첨부파일을 업로드하지 못했습니다." },
      { status: 500 },
    );
  }

  const { error: insertError } = await admin
    .from("agreement_offer_attachments")
    .insert({
      agreement_id: agreementId,
      content_sha256: contentSha256,
      content_type: file.type,
      file_name: fileName,
      file_size: file.size,
      storage_path: storagePath,
      uploaded_by_user_id: user.id,
    });
  if (insertError) {
    await admin.storage.from("agreement-offer-attachments").remove([storagePath]);
    return NextResponse.json(
      { error: "첨부파일 정보를 저장하지 못했습니다." },
      { status: 500 },
    );
  }

  return NextResponse.json({ storagePath }, { status: 201 });
}

function normalizedFileName(value: string) {
  const fileName = value
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (
    fileName.length === 0 ||
    fileName.length > 255 ||
    fileName.includes("/") ||
    fileName.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(fileName)
  ) {
    return null;
  }
  return fileName;
}

function canonicalAttachmentManifest(value: unknown) {
  if (!value || typeof value !== "object") return [];
  const attachments = (value as { attachments?: unknown }).attachments;
  if (!Array.isArray(attachments)) return [];

  return attachments.flatMap((attachment) => {
    if (!attachment || typeof attachment !== "object") return [];
    const record = attachment as Record<string, unknown>;
    if (
      typeof record.contentSha256 !== "string" ||
      typeof record.contentType !== "string" ||
      typeof record.fileName !== "string" ||
      typeof record.fileSize !== "string"
    ) {
      return [];
    }
    return [
      {
        contentSha256: record.contentSha256,
        contentType: record.contentType,
        fileName: record.fileName,
        fileSize: record.fileSize,
      },
    ];
  });
}

async function sha256(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
