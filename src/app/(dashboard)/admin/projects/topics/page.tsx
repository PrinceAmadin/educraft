import { redirect } from "next/navigation";

/** The topic packages now live on their own tab of the project list. */
export default function TopicClientsPage() {
  redirect("/admin/projects?view=topics");
}
