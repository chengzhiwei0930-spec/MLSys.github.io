const stationRecord = "https://chengzhiwei0930-spec.github.io/mlsys-report-intake-2026/endpoint.json";
const latestStationRecord = "https://api.github.com/repos/chengzhiwei0930-spec/mlsys-report-intake-2026/contents/endpoint.json?ref=main";
const byId = id => document.getElementById(id);
const form = byId("report-form");
const fields = byId("report-fields");
const button = byId("submit-report");
const picker = byId("report-file");
const drop = byId("file-drop");
const studentInput = byId("student-id");
const nameInput = byId("full-name");
const deadline = Date.parse(byId("report-deadline").dateTime);
const maxPdfMB = Number(byId("max-pdf-mb").textContent);
const maxPdfBytes = maxPdfMB * 1_000_000;
let file = null;
let uploading = false;
let closed = false;
let deadlineTimer;
let activeReceipt = null;
let receiptRequest = 0;

function syncDeadline(forceClosed = false) {
  window.clearTimeout(deadlineTimer);
  const remaining = deadline - Date.now();
  closed = closed || forceClosed || remaining <= 0;
  fields.disabled = button.disabled = uploading || closed;
  form.hidden = closed && !uploading;
  byId("report-closed").hidden = !closed || uploading;
  if (!closed) deadlineTimer = window.setTimeout(() => syncDeadline(), Math.min(remaining, 2147483647));
}
function showError(message) {
  const error = byId("form-error");
  error.textContent = message;
  error.hidden = !message;
}
function sizeLabel(bytes) {
  return bytes < 1_000_000 ? Math.max(1, Math.round(bytes / 1000)) + " KB" : (bytes / 1_000_000).toFixed(1) + " MB";
}
function selectFile(next) {
  file = null;
  picker.value = "";
  showError("");
  if (next) byId("report-receipt").hidden = true;
  if (next && /\.pdf$/i.test(next.name) && next.size > 0 && next.size <= maxPdfBytes) {
    file = next;
  } else if (next) {
    showError("Choose a PDF no larger than " + maxPdfMB + " MB.");
  }
  byId("file-name").textContent = file ? file.name : "Choose a PDF";
  byId("file-hint").textContent = file ? sizeLabel(file.size) + " · Choose another file" : "or drag and drop it here";
}
function setProgress(percent) {
  byId("upload-progress").value = percent;
  byId("upload-label").textContent = percent === 100 ? "Checking and saving your PDF…" : "Uploading " + percent + "%";
}
async function publicJson(url, headers) {
  const response = await fetch(url, { headers, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error("Service unavailable");
  return response.json();
}
async function findStation() {
  // GitHub Pages can briefly cache the previous address after a reconnection.
  // Check reachability before sending any student details or PDF bytes.
  const stamp = Date.now();
  const sources = [
    [stationRecord + "?t=" + stamp, {}],
    [latestStationRecord + "&t=" + stamp, { Accept: "application/vnd.github.raw+json" }]
  ];
  for (const [url, headers] of sources) {
    try {
      const { origin } = await publicJson(url, headers);
      if (typeof origin !== "string" || !/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(origin)) continue;
      const status = await publicJson(origin + "/api/reports/status");
      if (status.course === "mlsys-reports-fall-2026" && status.privateReceipts) return origin;
    } catch { /* A freshly published address may already be available. */ }
  }
  throw new Error("The report service is reconnecting. Keep this page open and try again shortly.");
}
async function sendFile(pdf, studentId, fullName) {
  const origin = await findStation();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", origin + "/api/reports");
    xhr.withCredentials = false;
    xhr.setRequestHeader("Content-Type", "application/pdf");
    xhr.setRequestHeader("X-Report-Info", encodeURIComponent(JSON.stringify({studentId, fullName, fileName:pdf.name})));
    xhr.setRequestHeader("X-Report-Size", String(pdf.size));
    xhr.timeout = 10 * 60 * 1000;
    xhr.responseType = "json";
    xhr.upload.onprogress = e => { if (e.lengthComputable) setProgress(Math.round(e.loaded / e.total * 100)); };
    xhr.onerror = () => reject(new Error("Could not reach the upload service. Keep this page open and try again."));
    xhr.ontimeout = () => reject(new Error("The upload timed out. Check your connection and try again."));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300 && xhr.response?.report) return resolve(xhr.response.report);
      const problem = new Error(xhr.response?.error || "The upload did not finish. Please try again.");
      problem.status = xhr.status;
      reject(problem);
    };
    xhr.send(pdf);
  });
}
function beijingTime(value) {
  const format = new Intl.DateTimeFormat("en-GB", {year:"numeric", month:"short", day:"numeric", hour:"2-digit", minute:"2-digit", second:"2-digit", timeZone:"Asia/Shanghai"});
  return format.format(new Date(value)) + " (Beijing time)";
}
const receiptStates = {
  selected: ["Current version", "This is your current report. Save the receipt to check it later."],
  superseded: ["Previous version", "A different version is current. Use its receipt to view that PDF."],
  review: ["Awaiting staff review", "Your file is saved. Check the student ID and name below. If either is incorrect, submit again before the deadline."]
};
function receiptUrl(token) {
  const url = new URL(location.href);
  url.search = "";
  url.hash = "receipt=" + token;
  return url.href;
}
function versionNote(report) {
  if (report.status === "superseded" && report.selectedVersion) {
    return "Version " + report.selectedVersion + " is current. Open its receipt to view that PDF.";
  }
  if (report.status === "review" && report.selectedVersion) {
    return "Version " + report.selectedVersion + " remains current. Your PDF is saved for staff review because the names differ. Check your student ID and name below.";
  }
  return receiptStates[report.status][1];
}
function showReceipt(report, token, title = "Report received") {
  const [status] = receiptStates[report.status];
  const checkedAt = report.checkedAt || new Date();
  activeReceipt = {report, token, checkedAt};
  byId("receipt-heading").textContent = title;
  byId("receipt-message").textContent = "";
  byId("receipt-status").textContent = status;
  byId("receipt-status").parentElement.dataset.status = report.status;
  byId("receipt-status-note").textContent = versionNote(report);
  byId("receipt-checked").textContent = "Status checked " + beijingTime(checkedAt);
  byId("receipt-student").textContent = report.fullName + " · " + report.studentId;
  byId("receipt-filename").textContent = report.fileName;
  byId("receipt-version").textContent = String(report.version) + " · " + sizeLabel(report.size);
  byId("receipt-time").textContent = beijingTime(report.updatedAt);
  byId("receipt-link").href = receiptUrl(token);
  byId("receipt-details").hidden = false;
  byId("receipt-retry").hidden = true;
  byId("report-receipt").hidden = false;
  byId("receipt-heading").focus({preventScroll:true});
  byId("receipt-heading").scrollIntoView({block:"start"});
}

async function privateResponse(token, pdf = false) {
  const origin = await findStation();
  const response = await fetch(origin + "/api/reports/receipt" + (pdf ? "/pdf" : ""), {
    headers:{Authorization:"Bearer " + token}, cache:"no-store", credentials:"omit", referrerPolicy:"no-referrer",
    ...(pdf ? {} : {signal:AbortSignal.timeout(20000)})
  });
  if (response.status === 404) throw new Error("This receipt link is invalid. Open the link in your saved receipt.");
  if (!response.ok) throw new Error("Your receipt is temporarily unavailable. Please try again.");
  return response;
}
async function openPrivateReceipt() {
  const request = ++receiptRequest;
  const isReceipt = location.hash.startsWith("#receipt=");
  byId("report-intake").hidden = isReceipt;
  document.querySelector(".report-hero").hidden = isReceipt;
  byId("receipt-return").hidden = !isReceipt;
  byId("receipt-return").querySelector("a").href = location.pathname;
  if (!isReceipt) {
    activeReceipt = null;
    byId("report-receipt").hidden = true;
    return;
  }
  const token = location.hash.slice("#receipt=".length);
  activeReceipt = null;
  byId("receipt-details").hidden = true;
  byId("receipt-retry").hidden = true;
  byId("report-receipt").hidden = false;
  byId("receipt-heading").textContent = "Report receipt";
  byId("receipt-message").textContent = "Checking the current version…";
  try {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error("This receipt link is incomplete. Open the link in your saved receipt.");
    const response = await privateResponse(token);
    const {report} = await response.json();
    if (request === receiptRequest) showReceipt(report, token, "Report receipt");
  } catch (error) {
    if (request !== receiptRequest) return;
    byId("receipt-message").textContent = error.message;
    byId("receipt-retry").hidden = false;
  }
}
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function saveReceipt() {
  if (!activeReceipt) return;
  const {report, token, checkedAt} = activeReceipt;
  const doc = document.implementation.createHTMLDocument("Course Project Report Receipt");
  doc.documentElement.lang = "en";
  const meta = doc.createElement("meta");
  meta.setAttribute("charset", "utf-8");
  doc.head.prepend(meta);
  const viewport = doc.createElement("meta");
  viewport.name = "viewport";
  viewport.content = "width=device-width,initial-scale=1";
  const style = doc.createElement("style");
  style.textContent = "body{font:16px/1.6 system-ui,sans-serif;color:#16213a;max-width:42rem;margin:3rem auto;padding:0 1.25rem;overflow-wrap:anywhere}h1{font-size:1.8rem;line-height:1.2}a{color:#275dad;font-weight:700}p:last-child{color:#5d6980}";
  doc.head.append(viewport, style);
  function line(tag, text) {
    const element = doc.createElement(tag);
    element.textContent = text;
    doc.body.append(element);
    return element;
  }
  line("h1", "Course Project Report Receipt");
  line("p", report.fullName + " · Student ID " + report.studentId);
  line("p", report.fileName + " · Version " + report.version + " · " + sizeLabel(report.size));
  line("p", "Submitted at " + beijingTime(report.updatedAt));
  line("p", "Submission status on " + beijingTime(checkedAt) + " — " + receiptStates[report.status][0]);
  if (report.status !== "selected") line("p", versionNote(report));
  const link = line("a", "Check current version and download this PDF");
  link.href = receiptUrl(token);
  link.rel = "noreferrer";
  line("p", "Keep this receipt private. Anyone with the link can download this version.");
  downloadBlob(new Blob(["<!doctype html>\n", doc.documentElement.outerHTML], {type:"text/html;charset=utf-8"}),
               "report-receipt-" + report.studentId + "-v" + report.version + ".html");
}
byId("download-receipt").addEventListener("click", saveReceipt);
byId("download-pdf").addEventListener("click", async () => {
  if (!activeReceipt) return;
  const {report, token} = activeReceipt;
  const download = byId("download-pdf");
  download.disabled = true;
  byId("receipt-message").textContent = "Downloading your PDF…";
  try {
    const response = await privateResponse(token, true);
    let received = 0, percent = -1;
    const progress = new TransformStream({
      transform(chunk, controller) {
        received += chunk.byteLength;
        const next = Math.floor(received * 100 / report.size);
        if (next !== percent) byId("receipt-message").textContent = "Downloading your PDF… " + next + "%";
        percent = next;
        controller.enqueue(chunk);
      }
    });
    const blob = await new Response(response.body.pipeThrough(progress), {headers:{"Content-Type":"application/pdf"}}).blob();
    if (blob.size !== report.size) throw new Error("The download was incomplete. Try again.");
    const hash = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    const digest = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
    if (digest !== report.sha256) throw new Error("The downloaded PDF did not match the saved report. Try again.");
    downloadBlob(blob, report.fileName);
    byId("receipt-message").textContent = "";
  } catch (error) {
    byId("receipt-message").textContent = error.message;
  } finally {
    download.disabled = false;
  }
});
byId("receipt-retry").addEventListener("click", openPrivateReceipt);
byId("receipt-link").addEventListener("click", event => {
  if (event.currentTarget.href === location.href) {
    event.preventDefault();
    openPrivateReceipt();
  }
});
window.addEventListener("hashchange", openPrivateReceipt);
window.addEventListener("pageshow", event => {
  if (event.persisted && location.hash.startsWith("#receipt=")) openPrivateReceipt();
});

openPrivateReceipt();
syncDeadline();
window.addEventListener("pageshow", () => syncDeadline());
document.addEventListener("visibilitychange", () => { if (!document.hidden) syncDeadline(); });
form.addEventListener("input", () => {
  byId("report-receipt").hidden = true;
  showError("");
});
picker.addEventListener("change", () => selectFile(picker.files[0]));
drop.addEventListener("dragover", e => { e.preventDefault(); if (!uploading && !closed) drop.classList.add("is-dragging"); });
drop.addEventListener("dragleave", () => drop.classList.remove("is-dragging"));
drop.addEventListener("drop", e => {
  e.preventDefault();
  drop.classList.remove("is-dragging");
  if (uploading || closed) return;
  if (e.dataTransfer.files.length !== 1) { selectFile(null); return showError("Choose one report PDF at a time."); }
  selectFile(e.dataTransfer.files[0]);
});
form.addEventListener("submit", async e => {
  e.preventDefault();
  syncDeadline();
  if (uploading || closed) return;
  showError("");
  const studentId = studentInput.value.trim().normalize("NFKC").toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9._-]{0,39}$/.test(studentId) || studentId.endsWith(".")) {
    studentInput.focus();
    return showError("Check your student ID and try again.");
  }
  const fullName = nameInput.value.trim();
  if (!/\p{Script=Han}/u.test(fullName)) { nameInput.focus(); return showError("Enter your full name in Chinese characters."); }
  if (!file) { picker.focus(); return showError("Choose your report PDF."); }
  uploading = true;
  fields.disabled = button.disabled = true;
  byId("upload-state").hidden = false;
  setProgress(0);
  try {
    const signature = await file.slice(0, 8).text();
    if (!/^%PDF-\d\.\d/.test(signature)) throw new Error("Choose a valid PDF. Export your report as a PDF and try again.");
    const report = await sendFile(file, studentId, fullName);
    selectFile(null);
    if (!location.hash.startsWith("#receipt=")) showReceipt(report, report.receiptToken);
  } catch (err) {
    if (err.status === 410) syncDeadline(true);
    showError(err.message || "The upload did not finish. Please try again.");
  } finally {
    uploading = false;
    syncDeadline();
    byId("upload-state").hidden = true;
  }
});
