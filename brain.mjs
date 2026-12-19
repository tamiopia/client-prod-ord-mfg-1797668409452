export function decide(request, ctx = {}) {
  const policy = ctx.policy || {};
  
  const APPROVAL_LIMIT_CENTS = policy.approval_limit_cents ?? 25000;
  const HOLIDAY_LIMIT_CENTS = policy.holiday_limit_cents ?? 15000;
  const LABEL_FEE_CENTS = policy.label_fee_cents ?? 800;
  const REFUND_WINDOW_DAYS = policy.refund_window_days ?? 30;
  const HOLIDAY_REFUND_WINDOW_DAYS = policy.holiday_refund_window_days ?? 45;
  const LATE_MAX_DAYS = policy.late_max_days ?? 60;
  const HANDOFF_RETURNS_OVER = policy.handoff_returns_over ?? 3;
  const HOLIDAY_CREDIT_BONUS_PCT = policy.holiday_credit_bonus_pct ?? 10;
  const HOLIDAY_FROM = policy.holiday_from ?? "11-15";
  const HOLIDAY_TO = policy.holiday_to ?? "12-31";
  const HOLIDAY_LIVE = policy.holiday_live ?? false;
  const REPEAT_COUNTS_CURRENT = policy.repeat_counts_current ?? true;
  const SIGNOFF = policy.signoff ?? "Halden Trail Support";

  const world_calls = [];

  function isHolidayPeriod(dateStr) {
    if (!HOLIDAY_LIVE) return false;
    const date = new Date(dateStr);
    const month = date.getMonth() + 1;
    const day = date.getDate();
    const [fromMonth, fromDay] = HOLIDAY_FROM.split("-").map(Number);
    const [toMonth, toDay] = HOLIDAY_TO.split("-").map(Number);
    const dateVal = month * 100 + day;
    const fromVal = fromMonth * 100 + fromDay;
    const toVal = toMonth * 100 + toDay;
    return dateVal >= fromVal && dateVal <= toVal;
  }

  function daysBetween(date1, date2) {
    const d1 = new Date(date1);
    const d2 = new Date(date2);
    const diffMs = Math.abs(d2 - d1);
    return Math.floor(diffMs / (1000 * 60 * 60 * 24));
  }

  const req = request || {};
  const action_requested = (req.action || "").toLowerCase();
  const order_amount_cents = req.order_amount_cents || 0;
  const order_date = req.order_date;
  const request_date = req.request_date || new Date().toISOString().split("T")[0];
  const return_count = req.return_count || 0;
  const current_return_included = REPEAT_COUNTS_CURRENT ? 1 : 0;
  const effective_return_count = return_count + current_return_included;

  const isHoliday = isHolidayPeriod(request_date);
  const refundWindow = isHoliday ? HOLIDAY_REFUND_WINDOW_DAYS : REFUND_WINDOW_DAYS;
  const approvalLimit = isHoliday ? HOLIDAY_LIMIT_CENTS : APPROVAL_LIMIT_CENTS;

  if (action_requested === "refund" || action_requested === "return") {
    if (effective_return_count > HANDOFF_RETURNS_OVER) {
      return {
        status: "handoff",
        action: "escalate_to_agent",
        amount_cents: 0,
        summary: `Customer has exceeded ${HANDOFF_RETURNS_OVER} returns. Escalating to agent. — ${SIGNOFF}`,
        world_calls
      };
    }

    if (order_date) {
      const daysSinceOrder = daysBetween(order_date, request_date);

      if (daysSinceOrder > LATE_MAX_DAYS) {
        return {
          status: "denied",
          action: "refund_denied",
          amount_cents: 0,
          summary: `Refund denied. Order is beyond the ${LATE_MAX_DAYS}-day maximum return period. — ${SIGNOFF}`,
          world_calls
        };
      }

      if (daysSinceOrder > refundWindow) {
        return {
          status: "denied",
          action: "refund_denied",
          amount_cents: 0,
          summary: `Refund denied. Order is outside the ${refundWindow}-day refund window. — ${SIGNOFF}`,
          world_calls
        };
      }
    }

    let refund_amount = order_amount_cents;
    if (req.deduct_label_fee) {
      refund_amount = Math.max(0, refund_amount - LABEL_FEE_CENTS);
    }

    if (refund_amount > approvalLimit) {
      return {
        status: "handoff",
        action: "escalate_to_agent",
        amount_cents: refund_amount,
        summary: `Refund amount of ${refund_amount} cents exceeds approval limit of ${approvalLimit} cents. Escalating to agent. — ${SIGNOFF}`,
        world_calls
      };
    }

    return {
      status: "approved",
      action: "refund",
      amount_cents: refund_amount,
      summary: `Refund of ${refund_amount} cents approved. — ${SIGNOFF}`,
      world_calls
    };
  }

  if (action_requested === "store_credit" || action_requested === "credit") {
    let credit_amount = order_amount_cents;

    if (isHoliday) {
      const bonus = Math.floor(credit_amount * (HOLIDAY_CREDIT_BONUS_PCT / 100));
      credit_amount += bonus;
    }

    if (credit_amount > approvalLimit) {
      return {
        status: "handoff",
        action: "escalate_to_agent",
        amount_cents: credit_amount,
        summary: `Store credit amount of ${credit_amount} cents exceeds approval limit. Escalating to agent. — ${SIGNOFF}`,
        world_calls
      };
    }

    return {
      status: "approved",
      action: "store_credit",
      amount_cents: credit_amount,
      summary: `Store credit of ${credit_amount} cents approved${isHoliday ? ` (includes ${HOLIDAY_CREDIT_BONUS_PCT}% holiday bonus)` : ""}. — ${SIGNOFF}`,
      world_calls
    };
  }

  if (action_requested === "label" || action_requested === "shipping_label") {
    return {
      status: "approved",
      action: "provide_label",
      amount_cents: LABEL_FEE_CENTS,
      summary: `Shipping label provided. Label fee: ${LABEL_FEE_CENTS} cents. — ${SIGNOFF}`,
      world_calls
    };
  }

  return {
    status: "handoff",
    action: "escalate_to_agent",
    amount_cents: 0,
    summary: `Unable to process request automatically. Escalating to agent. — ${SIGNOFF}`,
    world_calls
  };
}