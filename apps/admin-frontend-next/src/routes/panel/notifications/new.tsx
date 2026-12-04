import { PageHeader } from "@/components/panel/PageHeader";
import { NotificationForm } from "./form";

export default function NewNotificationPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="New notification" />
      <NotificationForm mode="create" />
    </div>
  );
}