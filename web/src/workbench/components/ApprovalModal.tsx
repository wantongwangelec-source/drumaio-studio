import React from "react";
import { tPair, type Lang } from "../i18n";
import type { AgentApprovalDecision, AgentApprovalRequest } from "../ui-overlay/types";
import { Badge, Button, ModalDialog } from "../ui";

export interface ApprovalModalProps {
  lang: Lang;
  request: AgentApprovalRequest;
  onRespond: (decision: AgentApprovalDecision) => void;
}

export const ApprovalModal: React.FC<ApprovalModalProps> = ({ lang, request, onRespond }) => {
  const summaryLines = request.diff?.summaryLines?.filter((line) => line.trim().length > 0) ?? [];
  const hasArgs = Boolean(request.args && Object.keys(request.args).length > 0);

  return (
    <ModalDialog
      open
      onOpenChange={(next) => {
        if (!next) onRespond("deny");
      }}
      title={tPair(lang, "需要 Agent 操作确认", "Agent Action Approval")}
      closeLabel={tPair(lang, "拒绝并关闭", "Deny and close")}
      footer={
        <>
          <Button variant="danger" onClick={() => onRespond("deny")}>
            {tPair(lang, "拒绝", "Deny")}
          </Button>
          <Button onClick={() => onRespond("allow-session")}>
            {tPair(lang, "本会话允许同类", "Allow for Session")}
          </Button>
          <Button variant="primary" onClick={() => onRespond("allow-once")}>
            {tPair(lang, "仅本次允许", "Allow Once")}
          </Button>
        </>
      }
    >
      <div className="wb-approval-badges" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <Badge>{request.source}</Badge>
        <Badge variant="ok">{request.tool}</Badge>
        <Badge variant="warn">{request.category}</Badge>
      </div>

      {request.summary && <p className="wb-note">{request.summary}</p>}

      {summaryLines.length > 0 && (
        <ul className="wb-approval-diff-list">
          {summaryLines.map((line, idx) => (
            <li key={`${idx}-${line}`}>{line}</li>
          ))}
        </ul>
      )}

      {summaryLines.length === 0 && hasArgs && (
        <pre className="wb-pre">{JSON.stringify(request.args, null, 2)}</pre>
      )}
    </ModalDialog>
  );
};
