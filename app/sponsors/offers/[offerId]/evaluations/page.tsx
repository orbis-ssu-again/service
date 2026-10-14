import { permanentRedirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type PageProps = {
  params: Promise<{ offerId: string }>;
};

export default async function LegacySponsorOfferEvaluationsPage({
  params,
}: PageProps) {
  const { offerId } = await params;
  const supabase = await createSupabaseServerClient();
  const { data: agreement } = await supabase
    .from("agreements")
    .select("id")
    .eq("private_offer_id", offerId)
    .maybeSingle();

  if (agreement) {
    permanentRedirect(`/agreements/${agreement.id}`);
  }

  permanentRedirect("/sponsors/agreements");
}
