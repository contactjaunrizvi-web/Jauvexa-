import PDFDocument from "pdfkit";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const devanagariFont = path.resolve(__dirname, "../assets/NotoSansDevanagariUI-Regular.ttf");

export function createProjectPdf({ topic, level, language, studentName, className, institution, content }) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: "A4",
        margins: { top: 58, bottom: 58, left: 58, right: 58 },
        info: { Title: `Jauvexa AI Project — ${topic}`, Author: "Jauvexa AI" }
      });
      const chunks = [];
      doc.on("data", (chunk) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      doc.font("Helvetica-Bold").fontSize(24).fillColor("#263b70")
        .text("JAUVEXA AI", { align: "center" });
      doc.moveDown(0.5);
      doc.font("Helvetica-Bold").fontSize(19).fillColor("#111827")
        .text("PROJECT REPORT", { align: "center" });
      doc.moveDown(1.5);

      const details = [
        ["Project topic", topic],
        ["Level", level],
        ["Language", language],
        ["Student name", studentName || "Not provided"],
        ["Class / course", className || "Not provided"],
        ["Institution", institution || "Not provided"]
      ];

      doc.font("Helvetica").fontSize(11).fillColor("#222");
      for (const [label, value] of details) {
        doc.font("Helvetica-Bold").text(`${label}: `, { continued: true });
        doc.font("Helvetica").text(String(value));
        doc.moveDown(0.35);
      }

      doc.moveDown(1);
      doc.font("Helvetica-Bold").fontSize(15).fillColor("#263b70")
        .text("Project Content");
      doc.moveDown(0.5);
      const useDevanagari = language === "Hindi" || language === "Hinglish";
      if (useDevanagari) {
        doc.font(devanagariFont);
      } else {
        doc.font("Helvetica");
      }
      doc.fontSize(10.5).fillColor("#222")
        .text(content, { align: "left", lineGap: 4 });

      doc.moveDown(2);
      doc.fontSize(9).fillColor("#777")
        .text("Generated with Jauvexa AI. Please review the content for accuracy before submission.", {
          align: "center"
        });
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}
