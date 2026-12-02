import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default function PendingPage() {
  // Pending applications are displayed directly as cards inside the unified Workspace Hub ("/")
  redirect("/");
}
