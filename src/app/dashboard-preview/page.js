import { notFound, redirect } from "next/navigation";

export const metadata = {
  title: "Dashboard Preview",
  robots: { index: false, follow: false },
};

export default function DashboardPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();

  redirect("/");
}
