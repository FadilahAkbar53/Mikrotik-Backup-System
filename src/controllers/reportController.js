const db = require('../config/database');
const voucherReportService = require('../services/voucherReportService');
const activityLogService = require('../services/activityLogService');

function parseExportFilters(query = {}) {
    return {
        month: (query.month || '').trim(),
        date: (query.date || '').trim(),
        startDate: (query.start_date || '').trim(),
        endDate: (query.end_date || '').trim(),
        profile: (query.profile || '').trim(),
        search: (query.search || query.report_search || query.q || '').trim()
    };
}

function isSafeModeRequested(query = {}) {
    const val = String(query.safe_mode || '').toLowerCase();
    return val === '1' || val === 'true' || val === 'yes';
}

async function findAuthorizedRouter(user, routerId) {
    const router = await db('routers').where('id', routerId).first();
    if (!router) {
        return { error: 'Router tidak ditemukan.', status: 404, router: null };
    }
    if (user.role !== 'admin' && router.user_id !== user.id) {
        return { error: 'Akses ke data router ini ditolak.', status: 403, router: null };
    }
    return { error: null, status: 200, router };
}

const reportController = {
    /**
     * Display Voucher Report Dashboard
     */
    async index(req, res) {
        try {
            const user = req.session.user;

            // Load routers accessible by user
            let routersQuery = db('routers')
                .leftJoin('users', 'routers.user_id', 'users.id')
                .select('routers.id', 'routers.name', 'routers.user_id', 'routers.last_backup_time', 'users.name as owner_name')
                .orderBy('routers.name', 'asc');

            if (user.role !== 'admin') {
                routersQuery = routersQuery.where('routers.user_id', user.id);
            }

            const routers = await routersQuery;

            if (!routers || routers.length === 0) {
                return res.render('reports/index', {
                    title: 'Laporan Voucher Hotspot',
                    routers: [],
                    selectedRouter: null,
                    selectedRouterId: null,
                    summary: {
                        totalRevenue: 0,
                        totalRevenueFormatted: 'Rp 0',
                        totalVouchers: 0,
                        totalProfiles: 0,
                        activeDays: 0,
                        avgDailyRevenueFormatted: 'Rp 0'
                    },
                    monthlyBreakdown: [],
                    profileBreakdown: [],
                    dailyBreakdown: [],
                    transactions: [],
                    totalTransactions: 0,
                    currentPage: 1,
                    totalPages: 1,
                    availableMonths: [],
                    availableProfiles: [],
                    filters: { month: '', profile: '', search: '' }
                });
            }

            // Determine selected router
            let selectedRouterId = parseInt(req.query.router_id, 10);
            let selectedRouter = routers.find(r => r.id === selectedRouterId);

            if (!selectedRouter) {
                selectedRouter = routers[0];
                selectedRouterId = selectedRouter.id;
            }

            // Security check: non-admin can only view their own router
            if (user.role !== 'admin' && selectedRouter.user_id !== user.id) {
                req.flash('error', 'Akses ke data router ini ditolak.');
                return res.redirect('/reports');
            }

            // Filter parameters
            const date = (req.query.date || '').trim();
            const month = (req.query.month || '').trim();
            const profile = (req.query.profile || '').trim();
            const search = (req.query.search || req.query.q || '').trim();
            const page = Math.max(1, parseInt(req.query.page, 10) || 1);
            const limit = 20;

            const filters = { date, month, profile, search };

            // Fetch report aggregations
            const [
                summary,
                monthlyBreakdown,
                profileBreakdown,
                dailyBreakdown,
                transactionsData,
                availableMonths,
                availableProfiles
            ] = await Promise.all([
                voucherReportService.getReportSummary(selectedRouterId, filters),
                voucherReportService.getMonthlyBreakdown(selectedRouterId, { profile }),
                voucherReportService.getProfileBreakdown(selectedRouterId, { month }),
                voucherReportService.getDailyBreakdown(selectedRouterId, filters, null),
                voucherReportService.getTransactions(selectedRouterId, filters, page, limit),
                voucherReportService.getAvailableMonths(selectedRouterId),
                voucherReportService.getAvailableProfiles(selectedRouterId)
            ]);

            return res.render('reports/index', {
                title: `Laporan Voucher - ${selectedRouter.name}`,
                routers,
                selectedRouter,
                selectedRouterId,
                summary,
                monthlyBreakdown,
                profileBreakdown,
                dailyBreakdown,
                transactions: transactionsData.transactions,
                totalTransactions: transactionsData.total,
                currentPage: page,
                totalPages: transactionsData.totalPages,
                availableMonths,
                availableProfiles,
                filters
            });
        } catch (err) {
            console.error('[ReportController index] Error:', err);
            req.flash('error', 'Gagal memuat laporan voucher: ' + err.message);
            return res.redirect('/dashboard');
        }
    },

    /**
     * Trigger manual sync of voucher report from .rsc backups
     * Supports ?fresh=1 to wipe corrupted/stale data and rebuild cleanly
     */
    async sync(req, res) {
        try {
            const user = req.session.user;
            const routerId = parseInt(req.params.routerId, 10);
            const isFresh = req.query.fresh === '1' || req.body.fresh === '1' || req.query.fresh === 'true';

            const router = await db('routers').where('id', routerId).first();
            if (!router) {
                req.flash('error', 'Router tidak ditemukan.');
                return res.redirect('/reports');
            }

            if (user.role !== 'admin' && router.user_id !== user.id) {
                req.flash('error', 'Akses ditolak.');
                return res.redirect('/reports');
            }

            const result = await voucherReportService.syncAllRscFiles(routerId, { fresh: isFresh });
            
            if (isFresh) {
                req.flash('success', `Reset & Sinkronisasi Bersih Selesai! Data lama telah dibersihkan. Memindai ${result.filesProcessed} berkas .rsc resmi router '${router.name}', menghasilkan total ${result.totalExisting.toLocaleString('id-ID')} voucher valid.`);
            } else if (result.newInserted > 0) {
                req.flash('success', `Sinkronisasi berhasil! Memindai ${result.filesProcessed} berkas .rsc, ${result.newInserted} voucher baru berhasil diintegrasikan (total ${result.totalExisting.toLocaleString('id-ID')} voucher tersimpan tanpa duplikasi).`);
            } else {
                req.flash('info', `Sinkronisasi selesai! Memindai ${result.filesProcessed} berkas .rsc. Seluruh riwayat penjualan (${result.totalExisting.toLocaleString('id-ID')} voucher) sudah lengkap dan tersinkronisasi tanpa duplikasi.`);
            }

            const redirectUrl = req.headers.referer || `/reports?router_id=${routerId}`;
            return res.redirect(redirectUrl);
        } catch (err) {
            console.error('[ReportController sync] Error:', err);
            req.flash('error', 'Gagal sinkronisasi laporan voucher: ' + err.message);
            const redirectUrl = req.headers.referer || `/reports?router_id=${req.params.routerId}`;
            return res.redirect(redirectUrl);
        }
    },

    /**
     * Preview generated merged .rsc voucher report script (JSON)
     */
    async previewRsc(req, res) {
        try {
            const user = req.session.user;
            const routerId = parseInt(req.params.routerId, 10);
            const { error, status } = await findAuthorizedRouter(user, routerId);
            if (error) {
                return res.status(status).json({ success: false, message: error });
            }

            const filters = parseExportFilters(req.query);
            const safeMode = isSafeModeRequested(req.query);
            const previewLimit = parseInt(req.query.limit, 10) || 500;

            const result = await voucherReportService.previewRscReport(routerId, filters, {
                safeMode,
                previewLimit
            });

            return res.json({
                success: true,
                filename: result.filename,
                routerName: result.routerName,
                filterLabel: result.filterLabel,
                totalRecords: result.totalRecords,
                shownRecords: result.shownRecords,
                truncated: result.truncated,
                totalRevenueFormatted: result.totalRevenueFormatted,
                safeMode: result.safeMode,
                content: result.content
            });
        } catch (err) {
            console.error('[ReportController previewRsc] Error:', err);
            return res.status(500).json({
                success: false,
                message: 'Gagal membuat preview script .rsc: ' + err.message
            });
        }
    },

    /**
     * Generate and download a clean merged .rsc voucher report file
     */
    async exportRsc(req, res) {
        try {
            const user = req.session.user;
            const routerId = parseInt(req.params.routerId, 10);
            const { error, router } = await findAuthorizedRouter(user, routerId);
            if (error) {
                req.flash('error', error);
                return res.redirect('/reports');
            }

            const filters = parseExportFilters(req.query);
            const safeMode = isSafeModeRequested(req.query);
            const meta = await voucherReportService.getRscExportSummary(routerId, filters);

            if (meta.totalRecords === 0) {
                req.flash('warning', `Tidak ada transaksi voucher pada router '${router.name}' yang sesuai dengan filter (${meta.filterLabel}) untuk diexport ke .rsc.`);
                const redirectUrl = req.headers.referer || `/reports?router_id=${routerId}`;
                return res.redirect(redirectUrl);
            }

            res.setHeader('Content-Type', 'text/plain; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${meta.filename}"`);
            res.setHeader('X-Content-Type-Options', 'nosniff');

            await voucherReportService.streamRscReport(routerId, filters, { safeMode }, res);
            res.end();

            activityLogService.log({
                userId: user.id,
                routerId: router.id,
                type: 'report_export',
                action: 'Export Laporan Voucher (.RSC)',
                description: `Pengguna '${user.name}' mengexport ${meta.totalRecords.toLocaleString('id-ID')} transaksi voucher router '${router.name}' ke berkas '${meta.filename}' (${meta.filterLabel})`,
                status: 'success',
                ipAddress: req.ip,
                metadata: {
                    filename: meta.filename,
                    totalRecords: meta.totalRecords,
                    totalRevenue: meta.totalRevenue,
                    safeMode,
                    filters
                }
            });
        } catch (err) {
            console.error('[ReportController exportRsc] Error:', err);
            if (!res.headersSent) {
                req.flash('error', 'Gagal mengexport file report .rsc: ' + err.message);
                const redirectUrl = req.headers.referer || `/reports?router_id=${req.params.routerId}`;
                return res.redirect(redirectUrl);
            }
            res.end();
        }
    }
};

module.exports = reportController;
