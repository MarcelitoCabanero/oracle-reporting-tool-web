import {
  formatAmount,
  formatPct,
  formatPeso,
  formatPhTimestamp,
  formatQty,
  formatViberHeaderDate,
  type ViberSalesDetail,
} from './viberSalesApi';

interface RowSpec {
  label: string;
  col1: string;
  col2?: string;
}

const FONT_FAMILY = 'Inter, "Segoe UI", system-ui, -apple-system, sans-serif';

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = words[0]!;
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i]!;
      }
    }
    lines.push(current);
  }
  return lines.length > 0 ? lines : ['—'];
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawSection(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  title: string,
  headers: [string, string] | [string] | null,
  rows: RowSpec[]
): number {
  const headerH = 30;
  const subHeaderH = headers ? 22 : 0;
  const rowH = 24;
  const totalH = headerH + subHeaderH + rows.length * rowH + 6;

  drawRoundedRect(ctx, x, y, width, totalH, 8);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#e5e7eb';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Section header
  ctx.save();
  drawRoundedRect(ctx, x, y, width, headerH, 8);
  ctx.clip();
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(x, y, width, headerH);
  ctx.restore();

  ctx.beginPath();
  ctx.moveTo(x, y + headerH);
  ctx.lineTo(x + width, y + headerH);
  ctx.strokeStyle = '#e5e7eb';
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  ctx.font = `700 12px ${FONT_FAMILY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, x + 12, y + headerH / 2);

  let cursorY = y + headerH;

  if (headers) {
    ctx.fillStyle = '#64748b';
    ctx.font = `600 10.5px ${FONT_FAMILY}`;
    ctx.textAlign = 'right';
    if (headers.length === 2) {
      ctx.fillText(headers[0], x + width - 110, cursorY + subHeaderH / 2);
      ctx.fillText(headers[1], x + width - 12, cursorY + subHeaderH / 2);
    } else {
      ctx.fillText(headers[0], x + width - 12, cursorY + subHeaderH / 2);
    }
    ctx.beginPath();
    ctx.moveTo(x, cursorY + subHeaderH);
    ctx.lineTo(x + width, cursorY + subHeaderH);
    ctx.strokeStyle = '#f1f5f9';
    ctx.stroke();
    cursorY += subHeaderH;
  }

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const midY = cursorY + rowH / 2;

    if (i > 0) {
      ctx.beginPath();
      ctx.moveTo(x + 10, cursorY);
      ctx.lineTo(x + width - 10, cursorY);
      ctx.strokeStyle = '#f1f5f9';
      ctx.stroke();
    }

    ctx.fillStyle = '#475569';
    ctx.font = `500 11.5px ${FONT_FAMILY}`;
    ctx.textAlign = 'left';
    ctx.fillText(row.label, x + 12, midY);

    ctx.fillStyle = '#0f172a';
    ctx.font = `600 11.5px ${FONT_FAMILY}`;
    ctx.textAlign = 'right';

    if (row.col2 !== undefined) {
      ctx.fillText(row.col1, x + width - 110, midY);
      ctx.fillText(row.col2, x + width - 12, midY);
    } else {
      ctx.fillText(row.col1, x + width - 12, midY);
    }

    cursorY += rowH;
  }

  return y + totalH;
}

function sectionHeight(rowCount: number, hasHeaders: boolean): number {
  return 30 + (hasHeaders ? 22 : 0) + rowCount * 24 + 6;
}

/**
 * Renders the complete Viber EOD report template onto an offscreen 2x HTML5 Canvas
 * and downloads a crisp PNG image (including the Verified By stamp once verified).
 */
export async function exportViberSalesPng(detail: ViberSalesDetail): Promise<void> {
  const width = 900;
  const pad = 24;
  const colGap = 16;
  const colWidth = (width - pad * 2 - colGap) / 2;
  const dpr = 2;

  const discountRows: RowSpec[] = [
    { label: 'SC', col1: formatQty(detail.scDiscQty), col2: formatPeso(detail.scDiscAmt) },
    { label: 'PWD', col1: formatQty(detail.pwdDiscQty), col2: formatPeso(detail.pwdDiscAmt) },
    {
      label: 'Emp / NatAth / Solo Parent',
      col1: formatQty(detail.empDiscQty),
      col2: formatPeso(detail.empDiscAmt),
    },
  ];

  const msrRows: RowSpec[] = [
    { label: 'Dnt sold', col1: formatQty(detail.donutSoldQty), col2: formatPeso(detail.donutSoldAmt) },
    { label: 'Bvg', col1: formatQty(detail.beverageQty), col2: formatPeso(detail.beverageAmt) },
    { label: 'JPops', col1: formatQty(detail.jpopsQty), col2: formatPeso(detail.jpopsAmt) },
    { label: 'JClub', col1: formatQty(detail.jclubQty), col2: formatPeso(detail.jclubAmt) },
    { label: 'Pastry', col1: formatQty(detail.pastryQty), col2: formatPeso(detail.pastryAmt) },
    { label: 'JCool', col1: formatQty(detail.jcoolQty), col2: formatPeso(detail.jcoolAmt) },
  ];

  const highlightRows: RowSpec[] = [
    { label: 'Family Treats', col1: formatQty(detail.familyTreatsQty), col2: '—' },
    { label: 'Hot Food', col1: formatQty(detail.hotFoodQty), col2: '—' },
    { label: 'Premium Donuts', col1: formatQty(detail.premiumDonutsQty), col2: '—' },
    { label: 'Signature Drinks 20g', col1: formatQty(detail.sigDrinks20gQty), col2: '—' },
    { label: 'Signature Drinks 10g', col1: formatQty(detail.sigDrinks10gQty), col2: '—' },
    {
      label: 'Merchandise',
      col1: formatQty(detail.merchandiseQty),
      col2: formatPeso(detail.merchandiseAmt),
    },
    { label: 'Eco Bag', col1: formatQty(detail.ecoBagQty), col2: formatPeso(detail.ecoBagAmt) },
  ];

  const wasteRows: RowSpec[] = [
    { label: 'WP (Waste Plain)', col1: formatQty(detail.wastePlainWp) },
    { label: 'WT (Waste Topping)', col1: formatQty(detail.wasteToppingWt) },
    {
      label: 'Waste Dough',
      col1: `${formatQty(detail.wasteDoughPcs)} pcs / ${formatQty(detail.wasteDoughGrams)} g`,
    },
    { label: 'Raw Waste', col1: formatQty(detail.rawWaste) },
    { label: 'WFrozen Dough', col1: formatQty(detail.wasteFrozenDough) },
    { label: 'WE (Waste Estimate)', col1: formatQty(detail.wasteEstimateWe) },
    { label: 'WPL (Waste Plain)', col1: formatQty(detail.wastePlainWpl) },
    { label: 'WS (Waste Sales)', col1: formatQty(detail.wasteSalesWs) },
    { label: 'WJPops (Boxes)', col1: formatQty(detail.wasteJpopsBoxes) },
    { label: 'Staff Meal (pcs)', col1: formatQty(detail.staffMealPcs) },
  ];

  const allocRows: RowSpec[] = [
    { label: 'Sold', col1: formatQty(detail.allocSoldQty), col2: formatPct(detail.allocSoldPct) },
    { label: 'FOC', col1: formatQty(detail.allocFocQty), col2: formatPct(detail.allocFocPct) },
    { label: 'Waste', col1: formatQty(detail.allocWasteQty), col2: formatPct(detail.allocWastePct) },
    { label: 'Buffer', col1: formatQty(detail.allocBufferQty), col2: formatPct(detail.allocBufferPct) },
    {
      label: 'Variance',
      col1: formatQty(detail.allocVarianceQty),
      col2: formatPct(detail.allocVariancePct),
    },
    {
      label: 'Transfer',
      col1: formatQty(detail.allocTransferQty),
      col2: formatPct(detail.allocTransferPct),
    },
    { label: 'Produced', col1: formatQty(detail.allocProducedQty), col2: '—' },
  ];

  const last4Rows: RowSpec[] =
    detail.last4Hours.length > 0
      ? detail.last4Hours.map((h) => ({
          label: h.hourLabel,
          col1: `${formatQty(h.ringQty)} / ${formatQty(h.shellQty)}`,
        }))
      : [{ label: 'No hourly records', col1: '—' }];

  last4Rows.push({
    label: 'Last Transaction',
    col1: detail.lastTransactionTime ?? '—',
  });

  // Measure remarks lines before finalizing canvas height
  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  if (!measureCtx) {
    throw new Error('Browser Canvas 2D context is not available.');
  }
  measureCtx.font = `500 12px ${FONT_FAMILY}`;
  const remarksText = detail.remarks?.trim() || 'No remarks recorded.';
  const remarksLines = wrapText(measureCtx, remarksText, width - pad * 2 - 28);

  const headerBandH = 74;
  const kpiBandH = 88;
  const leftColH =
    sectionHeight(discountRows.length, true) +
    14 +
    sectionHeight(msrRows.length, true) +
    14 +
    sectionHeight(highlightRows.length, true);
  const rightColH =
    sectionHeight(wasteRows.length, true) +
    14 +
    sectionHeight(allocRows.length, true) +
    14 +
    sectionHeight(last4Rows.length, true);
  const columnsH = Math.max(leftColH, rightColH);
  const signoffH = 92 + Math.max(1, remarksLines.length) * 18;
  const totalHeight = pad + headerBandH + 14 + kpiBandH + 16 + columnsH + 16 + signoffH + pad;

  const canvas = document.createElement('canvas');
  canvas.width = width * dpr;
  canvas.height = totalHeight * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to initialize PNG export canvas.');
  }

  ctx.scale(dpr, dpr);

  // Outer paper background
  ctx.fillStyle = '#f8f8f7';
  ctx.fillRect(0, 0, width, totalHeight);

  // Header Banner
  const headerY = pad;
  drawRoundedRect(ctx, pad, headerY, width - pad * 2, headerBandH, 10);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#e5e7eb';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Brand top accent line
  ctx.fillStyle = '#ff6b1a';
  ctx.fillRect(pad + 1, headerY + 1, width - pad * 2 - 2, 4);

  const headerTitle = `${detail.locationName}: ${formatViberHeaderDate(detail.businessDate)}`;
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 17px ${FONT_FAMILY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(headerTitle, pad + 18, headerY + 32);

  ctx.fillStyle = '#64748b';
  ctx.font = `500 11.5px ${FONT_FAMILY}`;
  const submittedLine = `Viber Sales EOD Report  •  Submitted ${formatPhTimestamp(detail.submittedAt)}`;
  ctx.fillText(submittedLine, pad + 18, headerY + 54);

  // Status badge on top right
  const isVerified = detail.status === 'Verified';
  const badgeText = isVerified ? 'VERIFIED & LOCKED' : 'PENDING VERIFICATION';
  ctx.font = `700 11px ${FONT_FAMILY}`;
  const badgeW = ctx.measureText(badgeText).width + 24;
  const badgeX = width - pad - 18 - badgeW;
  const badgeY = headerY + 23;
  drawRoundedRect(ctx, badgeX, badgeY, badgeW, 28, 14);
  ctx.fillStyle = isVerified ? '#dcfce7' : '#fef3c7';
  ctx.fill();
  ctx.strokeStyle = isVerified ? '#86efac' : '#fcd34d';
  ctx.stroke();

  ctx.fillStyle = isVerified ? '#166534' : '#92400e';
  ctx.textAlign = 'center';
  ctx.fillText(badgeText, badgeX + badgeW / 2, badgeY + 14.5);

  // KPI Strip (6 cells)
  const kpiY = headerY + headerBandH + 14;
  const kpiW = width - pad * 2;
  drawRoundedRect(ctx, pad, kpiY, kpiW, kpiBandH, 10);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#e5e7eb';
  ctx.stroke();

  const kpis = [
    {
      label: 'NET SALES',
      value: formatPeso(detail.netSales),
      sub: `Tgt ${formatAmount(detail.targetNetSales)} (${formatPct(detail.netSalesAchievePct)})`,
    },
    {
      label: 'CUMULATIVE',
      value: formatPeso(detail.cumNetSales),
      sub: `Tgt ${formatAmount(detail.monthlyTargetNetSales)} (${formatPct(detail.cumAchievePct)})`,
    },
    {
      label: 'CC',
      value: formatQty(detail.customerCount),
      sub: 'Customer Count',
    },
    {
      label: 'APC',
      value: formatPeso(detail.apc),
      sub: 'Avg Per Check',
    },
    {
      label: 'MH',
      value: formatQty(detail.manHours),
      sub: 'Man Hours',
    },
    {
      label: 'CS',
      value: formatPeso(detail.costOfStaff),
      sub: `CS %: ${formatPct(detail.csPct)}`,
    },
  ];

  const cellW = kpiW / kpis.length;
  for (let i = 0; i < kpis.length; i++) {
    const item = kpis[i]!;
    const cx = pad + i * cellW;
    if (i > 0) {
      ctx.beginPath();
      ctx.moveTo(cx, kpiY + 10);
      ctx.lineTo(cx, kpiY + kpiBandH - 10);
      ctx.strokeStyle = '#e5e7eb';
      ctx.stroke();
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = '#64748b';
    ctx.font = `700 10px ${FONT_FAMILY}`;
    ctx.fillText(item.label, cx + 12, kpiY + 22);

    ctx.fillStyle = '#0f172a';
    ctx.font = `800 15px ${FONT_FAMILY}`;
    ctx.fillText(item.value, cx + 12, kpiY + 46);

    ctx.fillStyle = '#64748b';
    ctx.font = `500 10px ${FONT_FAMILY}`;
    ctx.fillText(item.sub, cx + 12, kpiY + 67);
  }

  // Two-column sections
  const colsTopY = kpiY + kpiBandH + 16;
  const leftX = pad;
  const rightX = pad + colWidth + colGap;

  let leftY = drawSection(ctx, leftX, colsTopY, colWidth, 'DISCOUNTS', ['Qty', 'Amount'], discountRows);
  leftY = drawSection(ctx, leftX, leftY + 14, colWidth, 'MSR CATEGORIES', ['Qty', 'Amount'], msrRows);
  drawSection(ctx, leftX, leftY + 14, colWidth, 'MENU ITEM HIGHLIGHTS', ['Qty', 'Amount'], highlightRows);

  let rightY = drawSection(
    ctx,
    rightX,
    colsTopY,
    colWidth,
    'DONUT SUMMARY (WASTE & BUFFER)',
    ['Value'],
    wasteRows
  );
  rightY = drawSection(
    ctx,
    rightX,
    rightY + 14,
    colWidth,
    'PERCENTAGE ALLOCATION',
    ['Qty', '%'],
    allocRows
  );
  drawSection(
    ctx,
    rightX,
    rightY + 14,
    colWidth,
    'LAST 4 HOURS SOLD DONUTS',
    ['Ring / Shell eq.'],
    last4Rows
  );

  // Sign-off Footer
  const footerY = colsTopY + columnsH + 16;
  drawRoundedRect(ctx, pad, footerY, width - pad * 2, signoffH, 10);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#e5e7eb';
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = `700 10.5px ${FONT_FAMILY}`;
  ctx.fillText('REMARKS', pad + 14, footerY + 20);

  ctx.fillStyle = '#1e293b';
  ctx.font = `500 12px ${FONT_FAMILY}`;
  let remarkCursorY = footerY + 38;
  for (const line of remarksLines) {
    ctx.fillText(line, pad + 14, remarkCursorY);
    remarkCursorY += 18;
  }

  const dividerY = remarkCursorY + 8;
  ctx.beginPath();
  ctx.moveTo(pad + 14, dividerY);
  ctx.lineTo(width - pad - 14, dividerY);
  ctx.strokeStyle = '#e5e7eb';
  ctx.stroke();

  const metaY = dividerY + 20;
  ctx.fillStyle = '#64748b';
  ctx.font = `700 10.5px ${FONT_FAMILY}`;
  ctx.fillText('MANAGER', pad + 14, metaY);

  ctx.fillStyle = '#0f172a';
  ctx.font = `700 13px ${FONT_FAMILY}`;
  ctx.fillText(detail.managerName || '—', pad + 14, metaY + 20);

  const verifiedColX = pad + (width - pad * 2) * 0.5;
  ctx.fillStyle = '#64748b';
  ctx.font = `700 10.5px ${FONT_FAMILY}`;
  ctx.fillText('VERIFIED BY', verifiedColX, metaY);

  if (isVerified) {
    ctx.fillStyle = '#15803d';
    ctx.font = `700 13px ${FONT_FAMILY}`;
    const verifiedStamp = detail.verifiedAt
      ? `${detail.verifiedBy ?? 'Verified'}  •  ${formatPhTimestamp(detail.verifiedAt)}`
      : detail.verifiedBy ?? 'Verified';
    ctx.fillText(verifiedStamp, verifiedColX, metaY + 20);
  } else {
    ctx.fillStyle = '#b45309';
    ctx.font = `600 12.5px ${FONT_FAMILY}`;
    ctx.fillText('Pending HQ Verification', verifiedColX, metaY + 20);
  }

  // Trigger download
  const safeLoc = detail.locationName.replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `ViberSales_${safeLoc}_${detail.businessDate}${isVerified ? '_VERIFIED' : ''}.png`;

  await new Promise<void>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        try {
          const dataUrl = canvas.toDataURL('image/png');
          const link = document.createElement('a');
          link.href = dataUrl;
          link.download = fileName;
          link.click();
          resolve();
        } catch (err) {
          reject(err);
        }
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      resolve();
    }, 'image/png');
  });
}
