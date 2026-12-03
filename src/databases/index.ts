import type { AppConfig, ResolvedSecrets } from "../config/index.js";
import type { AppLogger } from "../logging/logger.js";
import { PostgresClient } from "./postgresql/client.js";
import { PostgresMigrator } from "./postgresql/migrations.js";
import { TursoClient } from "./turso/client.js";
import { TursoMigrator } from "./turso/migrations.js";
import { MongoDatabase } from "./mongodb/client.js";
import { MongoMigrator } from "./mongodb/migrations.js";
import { RedisDatabase } from "./redis/client.js";
import type { DatabaseHealth } from "./types.js";
import { sanitizeErrorDetail } from "./types.js";
import {
  UserRepository,
  GroupRepository,
  AuditRepository,
} from "./postgresql/repositories/core.js";
import { EconomyRepository } from "./postgresql/repositories/economy.js";
import { BankRepository } from "./postgresql/repositories/bank.js";
import { LevelingRepository } from "./postgresql/repositories/leveling.js";
import { ModerationRepository } from "./postgresql/repositories/moderation.js";
import { AiRepository } from "./postgresql/repositories/ai.js";
import { MaintenanceRepository } from "./postgresql/repositories/maintenance.js";
import { AnnouncementRepository } from "./postgresql/repositories/announcements.js";
import { AutomationRepository } from "./postgresql/repositories/automation.js";
import { SchedulerRepository } from "./postgresql/repositories/scheduler.js";
import { OperationalRepository, CheckpointRepository } from "./turso/repositories.js";
import { ArchiveRepository } from "./mongodb/repositories.js";
import { CooldownStore } from "./redis/cooldowns.js";
import { LockManager } from "./redis/locks.js";
import { RedisCache } from "./redis/cache.js";
import { RateLimiterStore } from "./redis/ratelimit.js";

export interface DatabaseBundle {
  health: () => Promise<DatabaseHealth[]>;
  postgres?: PostgresClient;
  turso?: TursoClient;
  mongodb?: MongoDatabase;
  redis?: RedisDatabase;
  users?: UserRepository;
  groups?: GroupRepository;
  audit?: AuditRepository;
  economy?: EconomyRepository;
  bank?: BankRepository;
  leveling?: LevelingRepository;
  moderation?: ModerationRepository;
  ai?: AiRepository;
  maintenance?: MaintenanceRepository;
  announcements?: AnnouncementRepository;
  automation?: AutomationRepository;
  scheduler?: SchedulerRepository;
  operational?: OperationalRepository;
  checkpoints?: CheckpointRepository;
  archive?: ArchiveRepository;
  cooldowns?: CooldownStore;
  locks?: LockManager;
  cache?: RedisCache;
  rateLimiter?: RateLimiterStore;
}

export class DatabaseManager {
  public readonly bundle: DatabaseBundle;

  public constructor(
    private readonly config: AppConfig,
    private readonly secrets: ResolvedSecrets,
    private readonly logger: AppLogger,
  ) {
    this.bundle = { health: () => this.health() };
  }

  /** Every dependency failure is labelled so startup logs identify the store. */
  private async stage<T>(name: string, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      this.logger.error(
        { database: name, error: sanitizeErrorDetail(error) },
        "Database initialization failed",
      );
      throw new Error(`${name} initialization failed: ${sanitizeErrorDetail(error)}`, {
        cause: error,
      });
    }
  }

  public async initialize(): Promise<void> {
    const { databases } = this.config;

    if (databases.postgresql.enabled) {
      const initializePostgres = async (
        profileName: string,
        connectionString: string,
        ssl?: { ca: string; rejectUnauthorized: boolean },
      ): Promise<void> => {
        const client = new PostgresClient(connectionString, this.config, {
          profileName,
          ...(ssl ? { ssl } : {}),
        });
        await client.connect();
        await new PostgresMigrator(client, this.logger).migrate();
        this.bundle.postgres = client;
        this.bundle.users = new UserRepository(client);
        this.bundle.groups = new GroupRepository(client);
        this.bundle.audit = new AuditRepository(client);
        this.bundle.economy = new EconomyRepository(client);
        this.bundle.bank = new BankRepository(client);
        this.bundle.leveling = new LevelingRepository(client);
        this.bundle.moderation = new ModerationRepository(client);
        this.bundle.ai = new AiRepository(client);
        this.bundle.maintenance = new MaintenanceRepository(client);
        this.bundle.announcements = new AnnouncementRepository(client);
        this.bundle.automation = new AutomationRepository(client);
        this.bundle.scheduler = new SchedulerRepository(client);
      };

      const aivenSsl =
        this.secrets.postgresAivenUrl && this.secrets.postgresAivenCaCert
          ? {
              ca: this.secrets.postgresAivenCaCert,
              rejectUnauthorized: this.secrets.postgresAivenRejectUnauthorized,
            }
          : undefined;

      if (this.secrets.postgresUrl) {
        try {
          await this.stage("PostgreSQL", async () => {
            await initializePostgres("PostgreSQL", this.secrets.postgresUrl!);
          });
          this.logger.info("PostgreSQL connected and migrations verified");
        } catch (error) {
          if (this.secrets.postgresFailoverToAiven && this.secrets.postgresAivenUrl) {
            this.logger.warn(
              { error: sanitizeErrorDetail(error) },
              "Primary PostgreSQL initialization failed; attempting Aiven PostgreSQL failover",
            );
            await this.stage("PostgreSQL (Aiven failover)", async () => {
              await initializePostgres("PostgreSQL (Aiven)", this.secrets.postgresAivenUrl!, aivenSsl);
            });
            this.logger.warn("Aiven PostgreSQL connected and migrations verified after primary failure");
          } else {
            throw error;
          }
        }
      } else if (this.secrets.postgresAivenUrl) {
        await this.stage("PostgreSQL (Aiven)", async () => {
          await initializePostgres("PostgreSQL (Aiven)", this.secrets.postgresAivenUrl!, aivenSsl);
        });
        this.logger.info("Aiven PostgreSQL connected and migrations verified");
      } else {
        throw new Error("PostgreSQL is enabled but no connection string is configured.");
      }
    }

    if (databases.turso.enabled) {
      // Failure is intentionally fatal: a missing or inaccessible production
      // database must never be replaced by an empty local database.
      await this.stage("Turso", async () => {
        this.bundle.turso = new TursoClient(
          this.secrets.tursoUrl!,
          this.secrets.tursoToken!,
          this.config,
        );
        await this.bundle.turso.connect();
        await new TursoMigrator(this.bundle.turso, this.logger).migrate();
        if (databases.turso.verifyIntegrityOnStartup) {
          const result = await this.bundle.turso.integrityCheck();
          if (result !== "ok") throw new Error(`Integrity check returned ${result}`);
        }
        this.bundle.operational = new OperationalRepository(this.bundle.turso);
        this.bundle.checkpoints = new CheckpointRepository(this.bundle.turso);
      });
      this.logger.info("Turso connected, migrations verified and integrity confirmed");
    }

    if (databases.mongodb.enabled) {
      await this.stage("MongoDB", async () => {
        this.bundle.mongodb = new MongoDatabase(this.secrets.mongodbUrl!, this.config);
        await this.bundle.mongodb.connect();
        await new MongoMigrator(this.bundle.mongodb, this.logger).migrate();
        this.bundle.archive = new ArchiveRepository(this.bundle.mongodb);
      });
      this.logger.info("MongoDB connected and indexes verified");
    }

    if (databases.redis.enabled) {
      await this.stage("Redis", async () => {
        this.bundle.redis = new RedisDatabase(this.secrets.redisUrl!, this.config);
        await this.bundle.redis.connect();
        this.bundle.cooldowns = new CooldownStore(this.bundle.redis);
        this.bundle.locks = new LockManager(this.bundle.redis);
        this.bundle.cache = new RedisCache(this.bundle.redis, this.config.cache.maximumEntries);
        this.bundle.rateLimiter = new RateLimiterStore(this.bundle.redis);
      });
      this.logger.info("Redis connected");
    }
  }

  public async health(): Promise<DatabaseHealth[]> {
    const checks = await Promise.all(
      [this.bundle.postgres, this.bundle.turso, this.bundle.mongodb, this.bundle.redis]
        .filter((component) => component !== undefined)
        .map(async (component) => component!.health()),
    );
    return checks;
  }

  public async close(): Promise<void> {
    await this.bundle.redis?.close();
    await this.bundle.mongodb?.close();
    await this.bundle.turso?.close();
    await this.bundle.postgres?.close();
  }
}
