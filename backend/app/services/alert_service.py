import logging
from datetime import datetime, timezone
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

import aiosmtplib
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.models.alert import AlertType, PriceAlert

logger = logging.getLogger(__name__)
settings = get_settings()


async def check_alerts(
    symbol: str,
    current_price: float,
    db: AsyncSession,
) -> None:
    result = await db.execute(
        select(PriceAlert).where(
            PriceAlert.symbol == symbol,
            PriceAlert.triggered.is_(False),
        )
    )
    alerts = result.scalars().all()

    for alert in alerts:
        fired = (
            alert.alert_type == AlertType.ABOVE and current_price >= alert.threshold
        ) or (alert.alert_type == AlertType.BELOW and current_price <= alert.threshold)

        if fired:
            alert.triggered = True
            alert.triggered_at = datetime.now(timezone.utc)
            await db.commit()
            await _send_alert_email(alert, current_price)


async def _send_alert_email(alert: PriceAlert, price: float) -> None:
    if not settings.smtp_user or not settings.alert_from_email:
        logger.warning("SMTP not configured — skipping alert email for %s", alert.symbol)
        return

    direction = "above" if alert.alert_type == AlertType.ABOVE else "below"
    name = alert.display_name or alert.symbol

    html = f"""
    <h2>炬火 Price Alert Triggered</h2>
    <p>
        <strong>{name} ({alert.symbol}.{alert.market})</strong> is now
        <strong>{price:.4f}</strong> — {direction} your threshold of
        <strong>{alert.threshold:.4f}</strong>.
    </p>
    <p style="color:#888;font-size:12px;">
        This alert has been marked as triggered and will not fire again.
    </p>
    """

    message = MIMEMultipart("alternative")
    message["From"] = settings.alert_from_email
    message["To"] = alert.email
    message["Subject"] = f"[炬火] {name} {direction} {alert.threshold:.4f}"
    message.attach(MIMEText(html, "html"))

    try:
        await aiosmtplib.send(
            message,
            hostname=settings.smtp_host,
            port=settings.smtp_port,
            username=settings.smtp_user,
            password=settings.smtp_password,
            start_tls=True,
        )
        logger.info("Alert email sent for %s to %s", alert.symbol, alert.email)
    except Exception as exc:
        logger.error("Failed to send alert email for %s: %s", alert.symbol, exc)
