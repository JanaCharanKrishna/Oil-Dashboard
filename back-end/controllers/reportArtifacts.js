import { pgPool } from "../db/postgres.js";
import { getPresignedGetUrl } from "../aws/s3.js"; // you will add this helper

export async function getReportArtifacts(req, res) {
  try {
    const reportId = Number(req.params.reportId);
    if (!reportId) return res.status(400).json({ error: "Invalid reportId" });

    const { rows } = await pgPool.query(
      `SELECT s3_csv_key, s3_json_key, s3_pdf_key FROM reports WHERE id = $1`,
      [reportId]
    );

    if (!rows.length) {
      return res.status(404).json({ error: "Report not found" });
    }

    const r = rows[0];

    if (!r.s3_csv_key && !r.s3_json_key && !r.s3_pdf_key) {
      return res.status(404).json({
        error: "Artifact not available",
        detail: "All S3 keys are null for this report",
      });
    }

    const urls = {};
    if (r.s3_csv_key) urls.csv = await getPresignedGetUrl(r.s3_csv_key, 60 * 10);
    if (r.s3_json_key) urls.json = await getPresignedGetUrl(r.s3_json_key, 60 * 10);
    if (r.s3_pdf_key) urls.pdf = await getPresignedGetUrl(r.s3_pdf_key, 60 * 10);

    res.json({
      reportId,
      keys: {
        csv: r.s3_csv_key,
        json: r.s3_json_key,
        pdf: r.s3_pdf_key,
      },
      urls,
      expiresInSec: 600,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "presign failed", detail: String(e) });
  }
}
