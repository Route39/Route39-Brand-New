import { useQuery } from "@apollo/client";
import { useParams } from "react-router-dom";

import { ErrorBlock, LoadingBlock } from "@/components/panel/StateBlock";
import { PageHeader } from "@/components/panel/PageHeader";
import { SCHEDULED_NOTIFICATION_QUERY } from "@/lib/graphql/documents/scheduled-notifications";
import { NotificationForm } from "./form";

export default function EditNotificationPage() {
  const { id } = useParams();
  const { data, loading, error } = useQuery(SCHEDULED_NOTIFICATION_QUERY, {
    variables: { id: id! },
    skip: !id,
    fetchPolicy: "network-only",
  });
  if (loading && !data) return <LoadingBlock />;
  if (error) return <ErrorBlock message={error.message} />;
  if (!data?.scheduledNotification) return <ErrorBlock message="Notification not found." />;
  const n = data.scheduledNotification;
  return (
    <div className="space-y-6">
      <PageHeader title={n.title} />
      <NotificationForm
        mode="edit"
        id={n.id}
        initialValues={{
          title: n.title,
          body: n.body,
          audience: n.audience,
          frequency: n.frequency,
          sendTime: n.sendTime,
          sendDate: n.sendDate ?? "",
          enabled: n.enabled,
        }}
      />
    </div>
  );
}