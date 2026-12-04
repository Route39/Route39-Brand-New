import { useMutation } from "@apollo/client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { z } from "zod";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/forms/Field";
import { FormActions, FormGrid, FormSection, FormShell } from "@/components/forms/FormShell";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useConfirm } from "@/providers/ConfirmProvider";
import {
  DELETE_SCHEDULED_NOTIFICATION_MUTATION,
  SAVE_SCHEDULED_NOTIFICATION_MUTATION,
  SCHEDULED_NOTIFICATIONS_QUERY,
} from "@/lib/graphql/documents/scheduled-notifications";

const schema = z
  .object({
    title: z.string().min(1, "Title is required").max(100),
    body: z.string().min(1, "Notification text is required").max(300),
    audience: z.enum(["Riders", "Drivers", "Both"]),
    frequency: z.enum(["Once", "Daily"]),
    sendTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Pick a time"),
    sendDate: z.string().optional(),
    enabled: z.boolean(),
  })
  .refine((v) => v.frequency === "Daily" || Boolean(v.sendDate), {
    message: "Pick a date",
    path: ["sendDate"],
  });

type Values = z.infer<typeof schema>;

interface Props {
  mode: "create" | "edit";
  id?: string;
  initialValues?: Values;
}

export function NotificationForm({ mode, id, initialValues }: Props) {
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const refetchQueries = [{ query: SCHEDULED_NOTIFICATIONS_QUERY }];

  const {
    register,
    handleSubmit,
    control,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: initialValues ?? {
      title: "",
      body: "",
      audience: "Riders",
      frequency: "Daily",
      sendTime: "08:00",
      sendDate: "",
      enabled: false,
    },
  });
  const frequency = watch("frequency");

  const [saveOne] = useMutation(SAVE_SCHEDULED_NOTIFICATION_MUTATION, {
    refetchQueries,
    awaitRefetchQueries: true,
  });
  const [deleteOne, { loading: deleting }] = useMutation(DELETE_SCHEDULED_NOTIFICATION_MUTATION, {
    refetchQueries,
    awaitRefetchQueries: true,
  });

  const onSubmit = handleSubmit(async (values) => {
    setSubmitError(null);
    try {
      await saveOne({
        variables: {
          input: {
            ...(id ? { id } : {}),
            title: values.title,
            body: values.body,
            audience: values.audience,
            frequency: values.frequency,
            sendTime: values.sendTime,
            sendDate: values.frequency === "Once" ? values.sendDate : null,
            enabled: values.enabled,
          },
        },
      });
      toast.success(mode === "create" ? "Notification created" : "Notification updated");
      navigate("/notifications");
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Save failed");
    }
  });

  async function handleDelete() {
    if (!id || !(await confirm({ title: "Delete this notification?", actionLabel: "Delete", destructive: true }))) return;
    try {
      await deleteOne({ variables: { id } });
      toast.success("Notification deleted");
      navigate("/notifications");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    }
  }

  return (
    <FormShell onSubmit={onSubmit}>
      {submitError ? (
        <Alert variant="destructive">
          <AlertDescription>{submitError}</AlertDescription>
        </Alert>
      ) : null}

      <FormSection title="Message" description="This is exactly what users see on their phone.">
        <Field label="Notification title" htmlFor="title" error={errors.title?.message} required>
          <Input id="title" maxLength={100} {...register("title")} />
        </Field>
        <Field label="Notification text" htmlFor="body" error={errors.body?.message} required>
          <Textarea id="body" rows={3} maxLength={300} {...register("body")} />
        </Field>
      </FormSection>

      <FormSection title="Who and when" description="Times are in India time (IST).">
        <FormGrid>
          <Field label="Send to" htmlFor="audience">
            <Controller
              control={control}
              name="audience"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="audience">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Riders">Riders</SelectItem>
                    <SelectItem value="Drivers">Drivers</SelectItem>
                    <SelectItem value="Both">Riders and drivers</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </Field>
          <Field label="How often" htmlFor="frequency">
            <Controller
              control={control}
              name="frequency"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="frequency">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Daily">Every day</SelectItem>
                    <SelectItem value="Once">One time only</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </Field>
        </FormGrid>
        <FormGrid>
          {frequency === "Once" ? (
            <Field label="Date" htmlFor="sendDate" error={errors.sendDate?.message} required>
              <Input id="sendDate" type="date" {...register("sendDate")} />
            </Field>
          ) : null}
          <Field label="Time" htmlFor="sendTime" error={errors.sendTime?.message} required>
            <Input id="sendTime" type="time" {...register("sendTime")} />
          </Field>
        </FormGrid>
        <Field label="Active (turn off to pause)">
          <Controller
            control={control}
            name="enabled"
            render={({ field }) => (
              <Switch checked={field.value} onCheckedChange={field.onChange} />
            )}
          />
        </Field>
      </FormSection>

      <FormActions>
        {mode === "edit" ? (
          <Button
            type="button"
            variant="ghost"
            className="mr-auto text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={handleDelete}
            disabled={deleting}
          >
            <Trash2 className="size-4" />
            Delete
          </Button>
        ) : null}
        <Button type="button" variant="outline" onClick={() => navigate(-1)}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? <Spinner size="sm" className="text-primary-foreground" /> : "Save"}
        </Button>
      </FormActions>
    </FormShell>
  );
}