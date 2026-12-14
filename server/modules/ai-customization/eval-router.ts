import { Router } from "express";
import { timingSafeEqual } from "node:crypto";
import { executeConversionEval, ConversionEvalParams } from "./eval-service";

export const evalRouter = Router();

function hasValidEvalToken(authHeader: string | undefined): boolean {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return false;
  }
  const token = authHeader.slice("Bearer ".length).trim();
  const validToken = (process.env.CMS_SYNC_SECRET || process.env.SUPER_ADMIN_PASSWORD)?.trim();
  if (!validToken) return false;
  const tokenBuf = Buffer.from(token);
  const validBuf = Buffer.from(validToken);
  if (tokenBuf.length !== validBuf.length) return false;
  return timingSafeEqual(tokenBuf, validBuf);
}

// Endpoint for the CLI script or frontend to trigger an eval
evalRouter.post("/run", async (req, res) => {
  try {
    if (!hasValidEvalToken(req.headers.authorization)) {
      return res.status(401).json({ error: "Unauthorized eval access" });
    }

    const params: ConversionEvalParams = req.body;
    if (!params.typeKey || !params.inputTranscript) {
      return res.status(400).json({ error: "typeKey and inputTranscript are required" });
    }

    const result = await executeConversionEval(params);

    return res.json(result);
  } catch (err: any) {
    console.error("[EvalRouter] Error running eval:", err);
    return res.status(500).json({ error: "Internal server error during evaluation" });
  }
});

// Status endpoint: returns CMS status plus global memory count
evalRouter.get("/status", async (req, res) => {
  try {
    if (!hasValidEvalToken(req.headers.authorization)) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const { cmsService } = await import("./cms-service");
    const status = cmsService.getStatus();
    const globalMemory = cmsService.getGlobalMemoryContext();

    return res.json({
      ...status,
      globalMemoryActive: globalMemory.length > 0,
      globalMemoryPreview: globalMemory.slice(0, 500),
    });
  } catch (err: any) {
    return res.status(500).json({ error: "Internal server error" });
  }
});
