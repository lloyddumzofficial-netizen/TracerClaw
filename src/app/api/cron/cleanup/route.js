import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { deleteFromR2, deleteR2Prefix, s3Client, bucketName } from '@/lib/cloudflare';
import { ListObjectsV2Command } from '@aws-sdk/client-s3';
import { parseUpscaleJobMarker } from '@/lib/standaloneUpscale';
import { refundUpscaleJob, settleUpscaleJob, UPSCALE_JOB_FIELDS } from '@/server/upscale/jobs';
import { logger } from '@/lib/logger';
import { getRecoverableAttemptOutput } from '@/server/billing/recoverAttemptOutput';
import { reconcileArtworkEdits } from '@/server/artworkEdits/service';
import { maintainDesignExtract } from '@/server/designExtract/maintenance';
import { isGarmentTraceModeration } from '@/server/garmentModeration';

// Ensure this route doesn't run at the Edge since it uses AWS SDK heavily
export const runtime = 'nodejs';
export const maxDuration = 60;

const PROJECT_BATCH_LIMIT = 25;
const MOBILE_SCAN_LIMIT = 500;
const MOBILE_DELETE_LIMIT = 50;
const ZIP_BATCH_LIMIT = 25;
const UPSCALE_RECONCILE_LIMIT = 20;
const GENERATION_RECONCILE_LIMIT = 20;
const GENERATION_STALE_MINUTES = 15;
const MOCKUP_QUEUE_STALE_MINUTES = 20;
// Let browser polling handle fresh jobs; reconcile abandoned work after 30 min.
const UPSCALE_STALE_MINUTES = 30;

const adminSupabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

// Recover durable outputs or refund terminal failures using the same settlement
// rules as /api/upscale. Transient outages leave jobs available for the next run.
async function reconcileAbandonedUpscales(results) {
  const staleBefore = new Date(Date.now() - UPSCALE_STALE_MINUTES * 60_000).toISOString();

  const { data: stale, error: staleErr } = await adminSupabase
    .from('projects')
    .select(UPSCALE_JOB_FIELDS)
    .eq('trace_type', 'upscale')
    .is('generated_image_url', null)
    .eq('refunded', false)
    .lt('created_at', staleBefore)
    .order('created_at', { ascending: true })
    .limit(UPSCALE_RECONCILE_LIMIT);

  if (staleErr) throw staleErr;
  if (!stale || stale.length === 0) return;

  if (!process.env.FAL_KEY) {
    console.warn('[Cron] FAL_KEY missing — skipping upscale reconciliation');
    return;
  }
  const { fal } = await import('@fal-ai/client');

  for (const project of stale) {
    try {
      // Share parsing and settlement with browser polling, including Topaz's
      // slash-containing endpoint and supported legacy ESRGAN/Aura jobs.
      const job = parseUpscaleJobMarker(project.ai_prompt);
      const snapshot = job
        ? await settleUpscaleJob({ db: adminSupabase, fal, project, refundAction: 'Refund (Abandoned Upscale)' })
        : { refunded: Boolean(project.credit_deducted || project.upscale_resolution) &&
            await refundUpscaleJob(adminSupabase, project, 'Refund (Unsubmitted Upscale)') };
      if (snapshot.status === 'COMPLETED') {
        results.upscalesRecovered++;
        logger.info('[Cron] Recovered abandoned upscale', { projectId: project.id });
      } else if (snapshot.refunded) {
        results.upscalesRefunded++;
        logger.info('[Cron] Refunded abandoned upscale', { projectId: project.id });
      }
    } catch (err) {
      console.error(`[Cron] Upscale reconciliation error for ${project.id}:`, err);
    }
  }
}

async function reconcileGenerationAttempts(results) {
  const staleBefore = new Date(Date.now() - GENERATION_STALE_MINUTES * 60_000).toISOString();
  const { data: attempts, error: attemptsError } = await adminSupabase
    .from('generation_attempts')
    .select('id, user_id, project_id, operation, created_at, error_code')
    .eq('status', 'processing')
    .neq('operation', 'artwork_edit')
    .neq('operation', 'garment_pair')
    .lt('created_at', staleBefore)
    .order('created_at', { ascending: true })
    .limit(GENERATION_RECONCILE_LIMIT);

  // During a staged deploy the cleanup route can run before migration 020.
  if (attemptsError?.code === '42P01' || attemptsError?.code === 'PGRST205') return;
  if (attemptsError) throw attemptsError;
  if (!attempts?.length) return;

  for (const attempt of attempts) {
    try {
      const { data: project, error: projectError } = await adminSupabase
        .from('projects')
        .select('generated_image_url, svg_url')
        .eq('id', attempt.project_id)
        .eq('user_id', attempt.user_id)
        .single();
      if (projectError) throw projectError;
      const moderationDecline = isGarmentTraceModeration(attempt.error_code);
      const savedOutput = moderationDecline ? null : getRecoverableAttemptOutput(attempt, project);
      if (savedOutput) {
        const { error: completeError } = await adminSupabase
          .from('generation_attempts')
          .update({ status: 'completed', result_url: savedOutput, updated_at: new Date().toISOString(), completed_at: new Date().toISOString() })
          .eq('id', attempt.id)
          .eq('status', 'processing');
        if (completeError) throw completeError;
        continue;
      }
      const { data: refundRows, error: refundError } = await adminSupabase
        .rpc('refund_generation_attempt', {
          target_user_id: attempt.user_id,
          target_attempt_id: attempt.id,
          refund_action: 'Refund (Interrupted Generation)',
          error_code_value: moderationDecline ? attempt.error_code : 'INTERRUPTED_GENERATION',
        });
      const refund = Array.isArray(refundRows) ? refundRows[0] : refundRows;
      if (refundError || !['refunded', 'already_refunded'].includes(refund?.status)) {
        logger.error('[Cron] Generation attempt refund failed', {
          attemptId: attempt.id,
          error: refundError || refund,
        });
        continue;
      }

      await adminSupabase
        .from('projects')
        .update({ failed_at: new Date().toISOString(), failed_step: attempt.operation })
        .eq('id', attempt.project_id)
        .eq('user_id', attempt.user_id);
      if (refund?.status === 'refunded') results.generationsRefunded++;
    } catch (error) {
      logger.error('[Cron] Generation attempt reconciliation failed', {
        attemptId: attempt.id,
        message: error?.message,
      });
    }
  }
}

async function reconcileInterruptedMockupClaims(results) {
  const staleBefore = new Date(Date.now() - MOCKUP_QUEUE_STALE_MINUTES * 60_000).toISOString();
  const { data: jobs, error } = await adminSupabase.from('mockup_jobs')
    .select('id,user_id,provider_requests')
    .eq('status', 'queueing')
    .lt('created_at', staleBefore)
    .order('created_at', { ascending: true })
    .limit(20);
  if (error?.code === '42P01' || error?.code === 'PGRST205') return;
  if (error) throw error;
  for (const job of jobs || []) {
    if (Object.keys(job.provider_requests || {}).length) continue;
    const { data } = await adminSupabase.rpc('refund_mockup_render', {
      target_user_id: job.user_id,
      target_job_id: job.id,
      error_code_value: 'INTERRUPTED_MOCKUP_SUBMISSION',
    });
    const refund = Array.isArray(data) ? data[0] : data;
    if (refund?.status === 'refunded') results.mockupJobsRefunded++;
  }
}

export async function GET(request) {
  // Simple cron secret check to prevent random people from triggering it
  const authHeader = request.headers.get('authorization');
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const results = {
    projectsDeleted: 0,
    projectsFailed: 0,
    mobileSyncDeleted: 0,
    zipCacheDeleted: 0,
    upscalesRecovered: 0,
    upscalesRefunded: 0,
    generationsRefunded: 0,
    mockupJobsRefunded: 0,
    projectBatchLimit: PROJECT_BATCH_LIMIT,
    mobileScanLimit: MOBILE_SCAN_LIMIT,
    mobileDeleteLimit: MOBILE_DELETE_LIMIT,
    zipBatchLimit: ZIP_BATCH_LIMIT,
    hasMoreProjects: false,
    hasMoreMobileSync: false,
    hasMoreZipCache: false,
  };

  try {
    // ─── 1. Delete projects older than 3 days ────────────────────────────────
    const threeDaysAgo = new Date();
    threeDaysAgo.setDate(threeDaysAgo.getDate() - 3);
    
    const { data: oldProjects, error: fetchErr } = await adminSupabase
      .from('projects')
      .select('id, original_image_url, generated_image_url, upscaled_image_url, svg_url, zip_url')
      .lt('created_at', threeDaysAgo.toISOString())
      .order('created_at', { ascending: true })
      .limit(PROJECT_BATCH_LIMIT + 1);

    if (fetchErr) throw fetchErr;
    const projectBatch = (oldProjects || []).slice(0, PROJECT_BATCH_LIMIT);
    results.hasMoreProjects = (oldProjects || []).length > PROJECT_BATCH_LIMIT;

    if (projectBatch.length > 0) {
      logger.info("[Cron] Found old projects to clean up", { count: projectBatch.length });

      for (const project of projectBatch) {
        try {
          // Delete all associated files from R2 first
          const urls = [
            project.original_image_url,
            project.generated_image_url,
            project.upscaled_image_url,
            project.svg_url,
            project.zip_url,
          ];
          for (const url of urls) {
            if (url && url !== 'REFUNDED') {
              await deleteFromR2(url, { allowedPrefixes: ['users/', `projects/${project.id}/`, 'bg-removed-'] });
            }
          }

          // Remove all project outputs, including older generated versions no
          // longer referenced by the row. A failed delete keeps the row for retry.
          await deleteR2Prefix(`projects/${project.id}/`, { allowedPrefixes: [`projects/${project.id}/`] });
          const { error: deleteError } = await adminSupabase.from('projects').delete().eq('id', project.id);
          if (deleteError) throw deleteError;
          results.projectsDeleted++;
          logger.info("[Cron] Deleted project and files", { projectId: project.id });
        } catch (err) {
          results.projectsFailed++;
          console.error(`[Cron] Error deleting project ${project.id}:`, err);
        }
      }
    } else {
      logger.info("[Cron] No old projects found");
    }

    // ─── 2. Delete orphaned mobile_sync uploads (older than 24 hours) ────────
    // These are temporary files uploaded from mobile that may never get attached to a project.
    try {
      const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { data: cursorRow, error: cursorError } = await adminSupabase
        .from('cleanup_scan_cursors')
        .select('last_key')
        .eq('scan_name', 'mobile_sync')
        .maybeSingle();
      if (cursorError) throw cursorError;
      const listCmd = new ListObjectsV2Command({
        Bucket: bucketName,
        Prefix: 'users/',
        MaxKeys: MOBILE_SCAN_LIMIT,
        ...(cursorRow?.last_key ? { StartAfter: cursorRow.last_key } : {}),
      });
      const listResult = await s3Client.send(listCmd);
      results.hasMoreMobileSync = Boolean(listResult.IsTruncated);
      let lastScannedKey = cursorRow?.last_key || null;

      if (listResult.Contents) {
        for (const obj of listResult.Contents) {
          if (results.mobileSyncDeleted >= MOBILE_DELETE_LIMIT) {
            results.hasMoreMobileSync = true;
            break;
          }
          if (obj.Key?.includes('/mobile_sync/') && obj.LastModified && obj.LastModified.toISOString() < oneDayAgo) {
            await deleteFromR2(`${process.env.CLOUDFLARE_PUBLIC_URL}/${obj.Key}`, { allowedPrefixes: ['users/'] });
            results.mobileSyncDeleted++;
            logger.info("[Cron] Purged orphaned mobile sync file", { key: obj.Key });
          }
          if (obj.Key) lastScannedKey = obj.Key;
        }
      }
      const { error: saveCursorError } = await adminSupabase
        .from('cleanup_scan_cursors')
        .upsert({ scan_name: 'mobile_sync', last_key: results.hasMoreMobileSync ? lastScannedKey : null, updated_at: new Date().toISOString() });
      if (saveCursorError) throw saveCursorError;
    } catch (mobileErr) {
      // Non-fatal: log but don't fail the whole cron job
      console.warn('[Cron] Mobile sync cleanup failed (non-fatal):', mobileErr.message);
    }

    // ─── 3. Delete cached ZIP files older than 24 hours ───────────────────────
    try {
      const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { data: zipProjects, error: zipFetchErr } = await adminSupabase
        .from('projects')
        .select('id, zip_url')
        .not('zip_url', 'is', null)
        .lt('zip_generated_at', oneDayAgo)
        .order('zip_generated_at', { ascending: true })
        .limit(ZIP_BATCH_LIMIT + 1);

      if (zipFetchErr) throw zipFetchErr;
      const zipBatch = (zipProjects || []).slice(0, ZIP_BATCH_LIMIT);
      results.hasMoreZipCache = (zipProjects || []).length > ZIP_BATCH_LIMIT;

      for (const project of zipBatch) {
        await deleteFromR2(project.zip_url, { allowedPrefixes: [`projects/${project.id}/`] });
        await adminSupabase
          .from('projects')
          .update({ zip_url: null, zip_signature: null, zip_generated_at: null })
          .eq('id', project.id);
        results.zipCacheDeleted++;
      }
    } catch (zipErr) {
      console.warn('[Cron] ZIP cache cleanup failed (non-fatal):', zipErr.message);
    }

    // ─── 4. Settle standalone upscales the client never polled to completion ──
    try {
      await reconcileAbandonedUpscales(results);
    } catch (upscaleErr) {
      console.warn('[Cron] Upscale reconciliation failed (non-fatal):', upscaleErr.message);
    }

    // ─── 5. Refund serverless runs interrupted before their catch block ──────
    try {
      await reconcileGenerationAttempts(results);
      await reconcileArtworkEdits();
    } catch (generationErr) {
      console.warn('[Cron] Generation reconciliation failed (non-fatal):', generationErr.message);
    }

    // ─── 6. Recover claims interrupted before provider submission ───────────
    // Active render recovery and complete R2-prefix cleanup run in dedicated,
    // short-batch cron routes so this general maintenance task stays bounded.
    try {
      await reconcileInterruptedMockupClaims(results);
    } catch (mockupErr) {
      console.warn('[Cron] Mockup claim recovery failed (non-fatal):', mockupErr.message);
    }

    logger.info("[Cron] Done", results);
    try { await maintainDesignExtract(); } catch (error) { console.warn('[Cron] Design Extract maintenance will retry:', error.message); }
    return NextResponse.json({ success: true, ...results });

  } catch (error) {
    console.error('[Cron Error]:', error);
    return NextResponse.json({ error: 'Cleanup failed', ...results }, { status: 500 });
  }
}
