import { nameLogo, parseLogo } from "@/lib/company";
import { getCompany } from "@/lib/services/company";

export const dynamic = "force-dynamic";

/**
 * This company's logo, for the menu, the sign-in page and printed documents. Its own when one was
 * set up with the system; VIOCHEM's from public/logo.png; otherwise the company's name in large letters.
 * Open to anyone, like the sign-in page that shows it.
 */
export async function GET() {
  const company = await getCompany();
  const headers = { "Cache-Control": "no-cache" };
  const own = parseLogo(company.logo);
  if (own) return new Response(new Uint8Array(own.bytes), { headers: { ...headers, "Content-Type": own.type } });
  // A static file, served as it always was.
  if (company.isViochem) return new Response(null, { status: 307, headers: { ...headers, Location: "/logo.png" } });
  return new Response(nameLogo(company.name), { headers: { ...headers, "Content-Type": "image/svg+xml" } });
}
