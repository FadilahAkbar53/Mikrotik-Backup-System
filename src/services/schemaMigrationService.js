const db = require('../config/database');

class SchemaMigrationService {
    async init() {
        try {
            const hasUsersTable = await db.schema.hasTable('users');
            if (!hasUsersTable) return;

            const hasFailedCount = await db.schema.hasColumn('users', 'failed_login_count');
            if (!hasFailedCount) {
                await db.schema.table('users', (t) => {
                    t.integer('failed_login_count').defaultTo(0);
                });
                console.log('[Schema Migration] Added failed_login_count column to users table.');
            }

            const hasLockoutUntil = await db.schema.hasColumn('users', 'lockout_until');
            if (!hasLockoutUntil) {
                await db.schema.table('users', (t) => {
                    t.timestamp('lockout_until').nullable().defaultTo(null);
                });
                console.log('[Schema Migration] Added lockout_until column to users table.');
            }

            const hasRoutersTable = await db.schema.hasTable('routers');
            if (hasRoutersTable) {
                const hasRouterIsActive = await db.schema.hasColumn('routers', 'is_active');
                if (!hasRouterIsActive) {
                    await db.schema.table('routers', (t) => {
                        t.boolean('is_active').notNullable().defaultTo(true).after('api_token');
                    });
                    console.log('[Schema Migration] Added is_active column to routers table.');
                }

                const hasDeactivatedAt = await db.schema.hasColumn('routers', 'deactivated_at');
                if (!hasDeactivatedAt) {
                    await db.schema.table('routers', (t) => {
                        t.timestamp('deactivated_at').nullable().defaultTo(null).after('last_backup_time');
                    });
                    console.log('[Schema Migration] Added deactivated_at column to routers table.');
                }

                const hasDeactivationReason = await db.schema.hasColumn('routers', 'deactivation_reason');
                if (!hasDeactivationReason) {
                    await db.schema.table('routers', (t) => {
                        t.string('deactivation_reason', 255).nullable().defaultTo(null).after('deactivated_at');
                    });
                    console.log('[Schema Migration] Added deactivation_reason column to routers table.');
                }
            }
        } catch (err) {
            console.warn('[Schema Migration Check]:', err.message);
        }
    }
}

module.exports = new SchemaMigrationService();
