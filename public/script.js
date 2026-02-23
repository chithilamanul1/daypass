let lastPdfBase64 = null;
let signatureDataUrl = null;
let logoDataUrl = null;

async function fetchImageAsDataUrl(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

async function fetchFirstImageAsDataUrl(urls) {
  for (const url of urls) {
    const dataUrl = await fetchImageAsDataUrl(url);
    if (dataUrl) return dataUrl;
  }
  return null;
}

function getJsPdf() {
  const jspdf = window.jspdf;
  return jspdf && jspdf.jsPDF ? jspdf.jsPDF : null;
}

function imageTypeFromDataUrl(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const m = dataUrl.match(/^data:image\/(png|jpeg|jpg)/i);
  if (!m) return null;
  const t = m[1].toUpperCase();
  return t === 'JPG' ? 'JPEG' : t;
}

function fmtDateInputValue(d) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function getFormData() {
  const driverName = document.getElementById('driverName').value.trim();
  const idCardNumber = document.getElementById('idCardNumber').value.trim();
  const vehicleNumber = document.getElementById('vehicleNumber').value.trim();
  const driverPhone = document.getElementById('driverPhone').value.trim();
  const date = document.getElementById('date').value;
  return { driverName, idCardNumber, vehicleNumber, driverPhone, date };
}

function validateRequired(data) {
  return data.driverName && data.idCardNumber && data.vehicleNumber && data.date;
}

function setStatus(msg, isError) {
  const el = document.getElementById('status');
  el.textContent = msg || '';
  el.style.color = isError ? '#b91c1c' : '#065f46';
}

async function buildPdf(data) {
  const jsPDF = getJsPdf();
  if (!jsPDF || !window.html2canvas) {
    throw new Error('PDF library not loaded. Check internet and refresh the page.');
  }

  // Populate data
  document.getElementById('lh-date').textContent = data.date;
  document.getElementById('lh-driver-name').textContent = data.driverName;
  document.getElementById('lh-driver-id').textContent = data.idCardNumber;
  document.getElementById('lh-vehicle-no').textContent = data.vehicleNumber;
  document.getElementById('lh-driver-phone').textContent = data.driverPhone || 'N/A';
  document.getElementById('lh-shipment-date').textContent = data.date;

  const logoImg = document.getElementById('lh-logo-img');
  if (logoDataUrl) {
    logoImg.src = logoDataUrl;
    logoImg.style.display = 'block';
  } else {
    logoImg.style.display = 'none';
  }

  const sigImg = document.getElementById('lh-signature-img');
  if (signatureDataUrl) {
    sigImg.src = signatureDataUrl;
    sigImg.style.display = 'block';
  } else {
    sigImg.style.display = 'none';
  }

  const exportContainer = document.getElementById('pdf-export-container');
  const template = document.getElementById('letterhead-template');

  // Temporarily make container visible but absolutely positioned off-screen to render
  exportContainer.style.width = '794px';
  exportContainer.style.height = '1123px';
  exportContainer.style.overflow = 'visible';

  // Render to canvas
  const canvas = await window.html2canvas(template, {
    scale: 2, // High resolution
    useCORS: true,
    backgroundColor: '#ffffff'
  });

  // Re-hide container
  exportContainer.style.width = '0';
  exportContainer.style.height = '0';
  exportContainer.style.overflow = 'hidden';

  const imgData = canvas.toDataURL('image/jpeg', 1.0);
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4'
  });

  const pdfWidth = doc.internal.pageSize.getWidth();
  const pdfHeight = (canvas.height * pdfWidth) / canvas.width;

  doc.addImage(imgData, 'JPEG', 0, 0, pdfWidth, pdfHeight);

  const pdfBytes = doc.output('arraybuffer');
  const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
  const reader = new FileReader();
  return new Promise((resolve) => {
    reader.onload = () => {
      const base64 = reader.result.split(',')[1];
      resolve({ blob: pdfBlob, base64 });
    };
    reader.readAsDataURL(pdfBlob);
  });
}

function parsePastedData() {
  const pasteData = document.getElementById('pasteData').value.trim();
  if (!pasteData) {
    setStatus('Paste data cannot be empty', true);
    return;
  }

  const parts = pasteData.split(',').map(p => p.trim());
  let vehicleNumber = '';
  let idCardNumber = '';
  let driverName = '';
  let driverPhone = '';

  const unmatchedParts = []; // To collect parts that don't match specific patterns

  parts.forEach(part => {
    const cleanPart = part.replace(/[\s-]/g, '').toUpperCase();

    // Vehicle Number: e.g., "Pp 8993", "AB-1234", "DAC-7517", "65-1234", "WP CAD 1234"
    if (!vehicleNumber && /^([A-Z]{2,5}\d{4}|\d{6,7})$/.test(cleanPart)) {
      vehicleNumber = part;
    }
    // ID Card Number: e.g., "870920326v", "199405900981"
    else if (!idCardNumber && (/^\d{9}[VvXx]$/i.test(cleanPart) || /^\d{12}$/.test(cleanPart))) {
      idCardNumber = part;
    }
    // Phone Number: e.g., "077 656 2266", "+94771234567"
    else if (!driverPhone && /^(\+94|0)?\d{9}$/.test(cleanPart)) {
      driverPhone = part;
    }
    // If a part doesn't match any specific pattern, add it to unmatchedParts
    else {
      unmatchedParts.push(part);
    }
  });

  // The remaining unmatched parts are likely the driver's name
  driverName = unmatchedParts.join(' ');

  document.getElementById('vehicleNumber').value = vehicleNumber;
  document.getElementById('idCardNumber').value = idCardNumber;
  document.getElementById('driverName').value = driverName;
  document.getElementById('driverPhone').value = driverPhone;

  setStatus('Data parsed and fields populated.');
}

async function previewPdf() {
  try {
    const data = getFormData();
    if (!validateRequired(data)) {
      setStatus('Fill all required fields', true);
      return;
    }
    setStatus('Generating preview...');
    const { blob, base64 } = await buildPdf(data);
    lastPdfBase64 = base64;
    const url = URL.createObjectURL(blob);
    const frame = document.getElementById('pdfFrame');
    frame.src = 'about:blank';
    frame.src = url;
    const link = document.getElementById('openPdfLink');
    if (link) {
      link.href = url;
      link.hidden = false;
    }
    try {
      window.open(url, '_blank', 'noopener');
    } catch { }
    setStatus('Preview ready');
  } catch (e) {
    setStatus(e && e.message ? e.message : 'Preview failed', true);
  }
}

async function downloadPdf() {
  try {
    const data = getFormData();
    if (!validateRequired(data)) {
      setStatus('Fill all required fields', true);
      return;
    }
    const { blob, base64 } = await buildPdf(data);
    lastPdfBase64 = base64;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `Day_Pass_${data.date}_${data.driverName.replace(/\\s+/g, '_')}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setStatus('PDF downloaded');
  } catch (e) {
    setStatus(e && e.message ? e.message : 'Download failed', true);
  }
}

async function sendEmail() {
  try {
    const data = getFormData();
    if (!validateRequired(data)) {
      setStatus('Fill all required fields', true);
      return;
    }
    if (!lastPdfBase64) {
      const built = await buildPdf(data);
      lastPdfBase64 = built.base64;
    }
    setStatus('Sending email...');
    const res = await fetch('/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data, pdfBase64: lastPdfBase64 })
    });
    const json = await res.json();
    if (!res.ok) {
      setStatus(json.error || 'Send failed', true);
    } else {
      setStatus('Email sent successfully');
    }
  } catch (e) {
    setStatus(e && e.message ? e.message : 'Send failed', true);
  }
}

window.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('date').value = fmtDateInputValue(new Date());
  document.getElementById('previewBtn').addEventListener('click', previewPdf);
  document.getElementById('downloadBtn').addEventListener('click', downloadPdf);
  document.getElementById('sendBtn').addEventListener('click', sendEmail);
  document.getElementById('parseBtn').addEventListener('click', parsePastedData);

  const uncache = '?v=' + Date.now();
  signatureDataUrl = await fetchFirstImageAsDataUrl(['/signature.png' + uncache, '/signature.jpg' + uncache]);
  logoDataUrl = await fetchFirstImageAsDataUrl(['/logo.png' + uncache, '/logo.jpg' + uncache]);
});
