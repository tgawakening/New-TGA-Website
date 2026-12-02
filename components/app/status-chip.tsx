import { CheckCheckIcon, CircleDashedIcon, RotateCcwIcon, SendIcon } from "lucide-react";
import type { TaskStatus } from "@/lib/today/types";
import { Badge } from "@/components/ui/badge";

const STATUS: Record<TaskStatus, { label: string; tone: "neutral" | "brand" | "success" | "warning"; Icon: typeof SendIcon }> = {
  not_started: { label: "Not started", tone: "neutral", Icon: CircleDashedIcon },
  submitted: { label: "Submitted", tone: "brand", Icon: SendIcon },
  reviewed: { label: "Reviewed", tone: "success", Icon: CheckCheckIcon },
  needs_another_try: { label: "Needs another try", tone: "warning", Icon: RotateCcwIcon },
};

/** Icon + words, never colour alone. */
export function StatusChip({ status }: { status: TaskStatus }) {
  const { label, tone, Icon } = STATUS[status];
  return (
    <Badge tone={tone}>
      <Icon aria-hidden="true" />
      {label}
    </Badge>
  );
}
