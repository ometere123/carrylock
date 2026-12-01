import { NextResponse } from "next/server";
import { runAdversarialCase } from "@/lib/adversarial";

export function POST(request: Request) {
  const id = new URL(request.url).searchParams.get("case");
  const result = id ? runAdversarialCase(id) : null;
  return NextResponse.json(result ?? { error: "Choose one of the bundled adversarial checks." }, {
    status: result ? 200 : 404, headers: { "Cache-Control": "no-store" },
  });
}
