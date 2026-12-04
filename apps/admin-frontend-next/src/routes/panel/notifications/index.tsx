import { useQuery } from "@apollo/client";
import { Plus } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/tables/DataTable";
import { PageHeader } from "@/components/panel/PageHeader";
import { SCHEDULED_NOTIFICATIONS_QUERY } from "@/lib/graphql/documents/scheduled-notifications";

type Row = {
  id: string;
  title: string;
  body: string;
  frequency: "Once" | "Daily";
  audience: string;
  sendTime: string;
  sendDate?: string | null;
  enabled: boolean;
  lastSentDate?: string | null;
};

function StatusBadge({ row }: { row: Row }) {
  if (!row.enabled) return <Badge variant="muted">Paused</Badge>;
  if (row.frequency === "Once" && row.lastSentDate) return <Badge variant="success">Sent</Badge>;
  return <Badge variant="default">Active</Badge>;
}

export default function NotificationsListPage() {
  const navigate = useNavigate();
  const { data, loading, error } = useQuery(SCHEDULED_NOTIFICATIONS_QUERY, {
    fetchPolicy: "cache-and-network",
  });
  const rows = (data?.scheduledNotifications ?? []) as Row[];

  const columns: DataTableColumn<Row>[] = [
    { key: "title", header: "Title", cell: (r) => <span className="font-medium">{r.title}</span> },
    {
      key: "body",
      header: "Text",
      cell: (r) => <span className="line-clamp-1 max-w-xs">{r.body}</span>,
    },
    {
      key: "when",
      header: "When (India time)",
      cell: (r) =>
        r.frequency === "Daily" ? `Every day at ${r.sendTime}` : `${r.sendDate} at ${r.sendTime}`,
    },
    { key: "audience", header: "Send to", cell: (r) => <Badge variant="outline">{r.audience}</Badge> },
    { key: "status", header: "Status", cell: (r) => <StatusBadge row={r} /> },
    { key: "lastSentDate", header: "Last sent", cell: (r) => r.lastSentDate ?? "—" },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        description="Quotes, festival wishes and important updates sent as push notifications."
        actions={
          <Button asChild>
            <Link to="/notifications/new">
              <Plus className="size-4" />
              New notification
            </Link>
          </Button>
        }
      />
      <DataTable
        columns={columns}
        rows={rows}
        totalCount={rows.length}
        loading={loading && !data}
        error={error?.message ?? null}
        rowKey={(r) => r.id}
        onRowClick={(r) => navigate(`/notifications/${r.id}`)}
      />
    </div>
  );
}