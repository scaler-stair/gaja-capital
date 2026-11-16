import * as path from "path";
import {
  ArnFormat,
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
  aws_certificatemanager as acm,
  aws_cloudtrail as cloudtrail,
  aws_cloudwatch as cloudwatch,
  aws_cloudwatch_actions as cwActions,
  aws_ec2 as ec2,
  aws_ecr_assets as assets,
  aws_ecs as ecs,
  aws_elasticloadbalancingv2 as elbv2,
  aws_events as events,
  aws_events_targets as targets,
  aws_guardduty as guardduty,
  aws_iam as iam,
  aws_kms as kms,
  aws_logs as logs,
  aws_rds as rds,
  aws_s3 as s3,
  aws_secretsmanager as secrets,
  aws_sns as sns,
  aws_sns_subscriptions as subscriptions,
  aws_wafv2 as wafv2,
} from "aws-cdk-lib";
import type { Construct } from "constructs";
import type { Config } from "./config";

const DB_NAME = "gaja_board";
const APP_PORT = 3000;
/** DPDP Rule 6(1)(e) asks for one year of logs; thirteen months leaves a margin. */
const LOG_RETENTION = logs.RetentionDays.THIRTEEN_MONTHS;
/** India regions an inference request may run in: Mumbai and Hyderabad. */
const INDIA_REGIONS = ["ap-south-1", "ap-south-2"];

export class GajaBoardStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps & { config: Config }) {
    super(scope, id, props);
    const { config } = props;

    // ------------------------------------------------------------------ encryption key
    // One customer-managed key, held in KMS in Mumbai, encrypts the database, its backups,
    // every secret and every application log. Disabling this key makes all of it unreadable.
    const key = new kms.Key(this, "DataKey", {
      alias: "gaja-board/data",
      description: "Gaja Board Intelligence: database, backups, secrets and logs",
      enableKeyRotation: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    key.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: "AllowCloudWatchLogs",
        principals: [new iam.ServicePrincipal(`logs.${this.region}.amazonaws.com`)],
        actions: ["kms:Encrypt*", "kms:Decrypt*", "kms:ReEncrypt*", "kms:GenerateDataKey*", "kms:Describe*"],
        resources: ["*"],
        conditions: {
          ArnLike: { "kms:EncryptionContext:aws:logs:arn": `arn:aws:logs:${this.region}:${this.account}:log-group:*` },
        },
      })
    );

    const logGroup = (name: string) =>
      new logs.LogGroup(this, `${name}Logs`, {
        logGroupName: `/gaja-board/${name.toLowerCase()}`,
        retention: LOG_RETENTION,
        encryptionKey: key,
        removalPolicy: RemovalPolicy.RETAIN,
      });

    // ------------------------------------------------------------------ network
    // Two kinds of subnet in two Mumbai data centres. "public" holds the load balancer and
    // the app container; "data" has no route to or from the internet and holds the database.
    const vpc = new ec2.Vpc(this, "Vpc", {
      ipAddresses: ec2.IpAddresses.cidr("10.40.0.0/16"),
      availabilityZones: ["ap-south-1a", "ap-south-1b"],
      natGateways: 0,
      subnetConfiguration: [
        { name: "public", subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24, mapPublicIpOnLaunch: false },
        { name: "data", subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
    });
    vpc.addGatewayEndpoint("S3Endpoint", { service: ec2.GatewayVpcEndpointAwsService.S3 });
    vpc.addFlowLog("FlowLog", {
      destination: ec2.FlowLogDestination.toCloudWatchLogs(logGroup("Network")),
      trafficType: ec2.FlowLogTrafficType.ALL,
    });

    const albSg = new ec2.SecurityGroup(this, "AlbSg", { vpc, description: "Load balancer: HTTPS from users", allowAllOutbound: false });
    const appSg = new ec2.SecurityGroup(this, "AppSg", { vpc, description: "App container: only from the load balancer", allowAllOutbound: false });
    const dbSg = new ec2.SecurityGroup(this, "DbSg", { vpc, description: "Database: only from the app container", allowAllOutbound: false });

    const sources = config.allowedCidrs.length ? config.allowedCidrs.map((c) => ec2.Peer.ipv4(c)) : [ec2.Peer.anyIpv4()];
    for (const source of sources) {
      albSg.addIngressRule(source, ec2.Port.tcp(443), "HTTPS");
      albSg.addIngressRule(source, ec2.Port.tcp(80), "HTTP, redirected to HTTPS");
    }
    albSg.addEgressRule(appSg, ec2.Port.tcp(APP_PORT), "To the app");
    appSg.addIngressRule(albSg, ec2.Port.tcp(APP_PORT), "From the load balancer");
    appSg.addEgressRule(dbSg, ec2.Port.tcp(5432), "To the database");
    appSg.addEgressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(443), "To AWS services over TLS (Bedrock, Secrets Manager, logs, image registry)");
    dbSg.addIngressRule(appSg, ec2.Port.tcp(5432), "From the app");

    // ------------------------------------------------------------------ database
    const engine = rds.DatabaseInstanceEngine.postgres({
      version: rds.PostgresEngineVersion.of(config.postgresMajorVersion, config.postgresMajorVersion),
    });
    const database = new rds.DatabaseInstance(this, "Database", {
      engine,
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [dbSg],
      publiclyAccessible: false,
      databaseName: DB_NAME,
      // The schema owner. Its password is generated here and never shown to anyone;
      // only the short-lived setup container reads it.
      credentials: rds.Credentials.fromGeneratedSecret("gaja_owner", { secretName: "gaja-board/db-owner", encryptionKey: key }),
      allocatedStorage: 20,
      maxAllocatedStorage: 50,
      storageType: rds.StorageType.GP3,
      storageEncrypted: true,
      storageEncryptionKey: key,
      multiAz: config.multiAz,
      caCertificate: rds.CaCertificate.RDS_CA_RSA2048_G1,
      parameterGroup: new rds.ParameterGroup(this, "DatabaseParameters", {
        engine,
        description: "TLS required; connections, schema changes and slow statements logged",
        parameters: {
          "rds.force_ssl": "1",
          log_connections: "1",
          log_disconnections: "1",
          log_statement: "ddl",
          log_min_duration_statement: "2000",
        },
      }),
      cloudwatchLogsExports: ["postgresql", "upgrade"],
      cloudwatchLogsRetention: LOG_RETENTION,
      // Daily automated backups with point-in-time recovery, encrypted with the same key.
      backupRetention: Duration.days(7),
      preferredBackupWindow: "19:30-20:30", // 01:00 to 02:00 IST
      preferredMaintenanceWindow: "sun:21:00-sun:22:00", // Monday 02:30 to 03:30 IST
      copyTagsToSnapshot: true,
      autoMinorVersionUpgrade: true,
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // ------------------------------------------------------------------ secrets
    const generated = (id: string, name: string, description: string, length: number, username?: string) =>
      new secrets.Secret(this, id, {
        secretName: `gaja-board/${name}`,
        description,
        encryptionKey: key,
        generateSecretString: {
          passwordLength: length,
          excludePunctuation: true,
          ...(username ? { secretStringTemplate: JSON.stringify({ username }), generateStringKey: "password" } : {}),
        },
      });
    const appDbSecret = generated("AppDbSecret", "db-app", "Database role the running app signs in with (rows only, no schema rights)", 40, "gaja_app");
    const sessionSecret = generated("SessionSecret", "session-signing-key", "Signs login sessions", 64);
    const superAdminSecret = generated("SuperAdminSecret", "first-super-admin-password", "Initial password of the first super admin; change it after first sign-in", 20);

    // Anthropic's own API needs a key. The stack creates its secret with a random placeholder,
    // and the real key is pasted over it in Secrets Manager after the first deploy (see
    // infra/README.md), so the key never appears in code, the template or a terminal.
    // Leave this definition unchanged afterwards: changing its properties would make
    // CloudFormation generate a new value and overwrite the real key.
    const onBedrock = config.aiProvider === "bedrock";
    const anthropicKeySecret = onBedrock
      ? undefined
      : generated(
          "AnthropicKeySecret",
          "anthropic-api-key",
          "Anthropic API key for Claude. Replace the generated placeholder with the real key, then force a new deployment of the gaja-board service.",
          32
        );

    // ------------------------------------------------------------------ app container
    const image = ecs.ContainerImage.fromDockerImageAsset(
      new assets.DockerImageAsset(this, "AppImage", {
        directory: path.join(__dirname, "..", ".."),
        platform: assets.Platform.LINUX_AMD64,
      })
    );
    const cluster = new ecs.Cluster(this, "Cluster", { vpc, clusterName: "gaja-board" });
    const task = new ecs.FargateTaskDefinition(this, "Task", {
      cpu: 512,
      memoryLimitMiB: 2048,
      runtimePlatform: { cpuArchitecture: ecs.CpuArchitecture.X86_64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX },
    });
    const appLogs = logGroup("App");
    const dbLocation = {
      DB_HOST: database.dbInstanceEndpointAddress,
      DB_PORT: database.dbInstanceEndpointPort,
      DB_NAME,
    };
    const appRole = {
      DB_USER: ecs.Secret.fromSecretsManager(appDbSecret, "username"),
      DB_PASSWORD: ecs.Secret.fromSecretsManager(appDbSecret, "password"),
    };

    // Runs first and exits: applies the schema, (re)creates the app's restricted database
    // role and the first super admin. Only this container ever holds the owner's password.
    const setup = task.addContainer("setup", {
      image,
      essential: false,
      command: ["node", "setup.cjs"],
      readonlyRootFilesystem: true,
      environment: {
        ...dbLocation,
        SUPERADMIN_EMAIL: config.superAdminEmail,
        SUPERADMIN_NAME: config.superAdminName,
        MAX_USERS: String(config.maxUsers),
      },
      secrets: {
        ...appRole,
        DB_ADMIN_USER: ecs.Secret.fromSecretsManager(database.secret!, "username"),
        DB_ADMIN_PASSWORD: ecs.Secret.fromSecretsManager(database.secret!, "password"),
        SUPERADMIN_PASSWORD: ecs.Secret.fromSecretsManager(superAdminSecret),
      },
      logging: ecs.LogDrivers.awsLogs({ logGroup: appLogs, streamPrefix: "setup" }),
    });

    const app = task.addContainer("app", {
      image,
      essential: true,
      portMappings: [{ containerPort: APP_PORT }],
      // Nothing can be written into the running container, so nothing can be planted in it.
      readonlyRootFilesystem: true,
      environment: {
        ...dbLocation,
        // Also selects the privacy notice wording (lib/privacy.ts).
        AI_PROVIDER: config.aiProvider,
        ...(onBedrock ? { BEDROCK_REGION: this.region, BEDROCK_MODEL_ID: config.bedrockModelId } : {}),
        MAX_USERS: String(config.maxUsers),
        ...(config.privacyContact ? { PRIVACY_CONTACT: config.privacyContact } : {}),
      },
      secrets: {
        ...appRole,
        SESSION_SECRET: ecs.Secret.fromSecretsManager(sessionSecret),
        ...(anthropicKeySecret ? { ANTHROPIC_API_KEY: ecs.Secret.fromSecretsManager(anthropicKeySecret) } : {}),
      },
      logging: ecs.LogDrivers.awsLogs({ logGroup: appLogs, streamPrefix: "app" }),
      // Lets a report that is being read finish before the container is replaced.
      stopTimeout: Duration.seconds(120),
    });
    app.addContainerDependencies({ container: setup, condition: ecs.ContainerDependencyCondition.SUCCESS });

    // With Bedrock, the app may call Claude only through Bedrock's India inference profiles,
    // which run in Mumbai and Hyderabad. No other model, provider or region is reachable with
    // this role. With Anthropic's API the role gets no Bedrock access at all.
    if (onBedrock) {
      const invoke = ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"];
      const indiaProfiles = `arn:aws:bedrock:${this.region}:${this.account}:inference-profile/in.anthropic.*`;
      task.taskRole.addToPrincipalPolicy(
        new iam.PolicyStatement({ sid: "InvokeIndiaInferenceProfiles", actions: invoke, resources: [indiaProfiles] })
      );
      task.taskRole.addToPrincipalPolicy(
        new iam.PolicyStatement({
          sid: "ModelsOnlyThroughIndiaProfiles",
          actions: invoke,
          resources: INDIA_REGIONS.map((r) => `arn:aws:bedrock:${r}::foundation-model/anthropic.*`),
          conditions: { StringLike: { "bedrock:InferenceProfileArn": indiaProfiles } },
        })
      );
      task.taskRole.addToPrincipalPolicy(
        new iam.PolicyStatement({
          sid: "DenyGlobalRouting",
          effect: iam.Effect.DENY,
          actions: invoke,
          resources: ["*"],
          conditions: { StringEquals: { "aws:RequestedRegion": "unspecified" } },
        })
      );
    }

    const service = new ecs.FargateService(this, "Service", {
      cluster,
      taskDefinition: task,
      desiredCount: 1,
      // The container has a public address only so it can reach AWS services without a NAT
      // gateway. Its security group accepts connections from the load balancer and nobody else.
      assignPublicIp: true,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroups: [appSg],
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      circuitBreaker: { rollback: true },
      healthCheckGracePeriod: Duration.seconds(180),
      enableExecuteCommand: false,
    });
    service.node.addDependency(database);

    // ------------------------------------------------------------------ HTTPS front door
    const certificate = config.certificateArn
      ? acm.Certificate.fromCertificateArn(this, "Certificate", config.certificateArn)
      : new acm.Certificate(this, "Certificate", {
          domainName: config.domainName,
          validation: acm.CertificateValidation.fromDns(),
        });

    const accessLogs = new s3.Bucket(this, "AccessLogs", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      lifecycleRules: [{ expiration: Duration.days(400) }],
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const alb = new elbv2.ApplicationLoadBalancer(this, "LoadBalancer", {
      vpc,
      internetFacing: true,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroup: albSg,
      dropInvalidHeaderFields: true,
      deletionProtection: true,
      // AI answers stream for a while; the default 60 seconds would cut long ones short.
      idleTimeout: Duration.seconds(300),
    });
    alb.logAccessLogs(accessLogs, "load-balancer");

    alb.addListener("Http", {
      port: 80,
      open: false,
      defaultAction: elbv2.ListenerAction.redirect({ protocol: "HTTPS", port: "443", permanent: true }),
    });
    const https = alb.addListener("Https", {
      port: 443,
      open: false,
      certificates: [certificate],
      // TLS 1.3 and 1.2 only, forward-secret ciphers, post-quantum key exchange where the browser supports it.
      sslPolicy: elbv2.SslPolicy.TLS13_12_RES_PQ,
      // Requests that do not name our domain (scanners hitting the raw address) get nothing.
      defaultAction: elbv2.ListenerAction.fixedResponse(403, { contentType: "text/plain", messageBody: "Forbidden" }),
    });
    https.addTargets("App", {
      priority: 10,
      conditions: [elbv2.ListenerCondition.hostHeaders([config.domainName])],
      port: APP_PORT,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targets: [service.loadBalancerTarget({ containerName: "app", containerPort: APP_PORT })],
      healthCheck: { path: "/api/health", healthyHttpCodes: "200", interval: Duration.seconds(30), timeout: Duration.seconds(10) },
      deregistrationDelay: Duration.seconds(30),
    });

    // ------------------------------------------------------------------ web application firewall
    const visibility = (metricName: string) => ({ cloudWatchMetricsEnabled: true, sampledRequestsEnabled: true, metricName });
    const pathStartsWith = (prefix: string): wafv2.CfnWebACL.StatementProperty => ({
      byteMatchStatement: {
        fieldToMatch: { uriPath: {} },
        positionalConstraint: "STARTS_WITH",
        searchString: prefix,
        textTransformations: [{ priority: 0, type: "NONE" }],
      },
    });
    // PDF uploads are binary and AI questions are free text: body-pattern rules would
    // misread both. Those routes are still signed-in only, same-origin only and rate limited.
    const notFreeFormBody: wafv2.CfnWebACL.StatementProperty = {
      notStatement: {
        statement: { orStatement: { statements: ["/api/uploads", "/api/chat", "/api/brief"].map(pathStartsWith) } },
      },
    };
    const managed = (
      name: string,
      priority: number,
      extra: Partial<wafv2.CfnWebACL.ManagedRuleGroupStatementProperty> = {}
    ): wafv2.CfnWebACL.RuleProperty => ({
      name,
      priority,
      overrideAction: { none: {} },
      statement: { managedRuleGroupStatement: { vendorName: "AWS", name, ...extra } },
      visibilityConfig: visibility(name),
    });
    const rateLimit = (name: string, priority: number, limit: number, scope?: wafv2.CfnWebACL.StatementProperty): wafv2.CfnWebACL.RuleProperty => ({
      name,
      priority,
      action: { block: {} },
      statement: {
        rateBasedStatement: { limit, evaluationWindowSec: 300, aggregateKeyType: "IP", ...(scope ? { scopeDownStatement: scope } : {}) },
      },
      visibilityConfig: visibility(name),
    });

    const webAcl = new wafv2.CfnWebACL(this, "WebAcl", {
      name: "gaja-board",
      scope: "REGIONAL",
      defaultAction: { allow: {} },
      visibilityConfig: visibility("gaja-board"),
      rules: [
        managed("AWSManagedRulesAmazonIpReputationList", 10),
        rateLimit("SignInAttemptsPerAddress", 20, 30, pathStartsWith("/api/auth/login")),
        rateLimit("RequestsPerAddress", 30, 1500),
        managed("AWSManagedRulesKnownBadInputsRuleSet", 40),
        managed("AWSManagedRulesCommonRuleSet", 50, {
          scopeDownStatement: notFreeFormBody,
          // The 8 KB body cap would reject ordinary form posts; the app enforces its own limits.
          ruleActionOverrides: [{ name: "SizeRestrictions_BODY", actionToUse: { count: {} } }],
        }),
        managed("AWSManagedRulesSQLiRuleSet", 60, { scopeDownStatement: notFreeFormBody }),
      ],
    });
    new wafv2.CfnWebACLAssociation(this, "WebAclAssociation", { resourceArn: alb.loadBalancerArn, webAclArn: webAcl.attrArn });

    // WAF requires this log group name prefix. Session cookies are removed before logging.
    const wafLogs = new logs.LogGroup(this, "FirewallLogs", {
      logGroupName: "aws-waf-logs-gaja-board",
      retention: LOG_RETENTION,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    new wafv2.CfnLoggingConfiguration(this, "WebAclLogging", {
      resourceArn: webAcl.attrArn,
      logDestinationConfigs: [Stack.of(this).formatArn({ service: "logs", resource: "log-group", resourceName: wafLogs.logGroupName, arnFormat: ArnFormat.COLON_RESOURCE_NAME })],
      redactedFields: [{ singleHeader: { Name: "cookie" } }, { singleHeader: { Name: "authorization" } }],
    });

    // ------------------------------------------------------------------ account-level monitoring
    if (config.enableCloudTrail) {
      // Tamper-evident record of every AWS API call in the account (who changed what, when).
      new cloudtrail.Trail(this, "AuditTrail", {
        trailName: "gaja-board-audit",
        isMultiRegionTrail: true,
        includeGlobalServiceEvents: true,
        enableFileValidation: true,
        bucket: new s3.Bucket(this, "AuditTrailBucket", {
          blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
          encryption: s3.BucketEncryption.S3_MANAGED,
          enforceSSL: true,
          versioned: true,
          lifecycleRules: [{ expiration: Duration.days(730), noncurrentVersionExpiration: Duration.days(30) }],
          removalPolicy: RemovalPolicy.RETAIN,
        }),
      });
    }
    if (config.enableGuardDuty) {
      // Continuous threat detection over network, DNS and API activity.
      new guardduty.CfnDetector(this, "ThreatDetection", { enable: true, findingPublishingFrequency: "FIFTEEN_MINUTES" });
    }

    if (config.alertEmail) {
      const alerts = new sns.Topic(this, "Alerts", { displayName: "Gaja Board Intelligence alerts" });
      alerts.addSubscription(new subscriptions.EmailSubscription(config.alertEmail));
      const alarm = (id: string, description: string, metric: cloudwatch.IMetric, threshold: number, op: cloudwatch.ComparisonOperator, periods = 2) =>
        new cloudwatch.Alarm(this, id, {
          alarmDescription: description,
          metric,
          threshold,
          comparisonOperator: op,
          evaluationPeriods: periods,
          treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        }).addAlarmAction(new cwActions.SnsAction(alerts));
      const GT = cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD;
      const LT = cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD;
      alarm("SiteErrors", "The app is returning server errors", alb.metrics.httpCodeTarget(elbv2.HttpCodeTarget.TARGET_5XX_COUNT, { period: Duration.minutes(5), statistic: "Sum" }), 5, GT);
      alarm("DatabaseCpu", "Database CPU above 80 percent", database.metricCPUUtilization({ period: Duration.minutes(5) }), 80, GT, 3);
      alarm("DatabaseStorage", "Database has under 4 GB of free storage", database.metricFreeStorageSpace({ period: Duration.minutes(15) }), 4 * 1024 ** 3, LT);
      alarm("FirewallBlocks", "The firewall is blocking an unusual number of requests", new cloudwatch.Metric({
        namespace: "AWS/WAFV2",
        metricName: "BlockedRequests",
        dimensionsMap: { WebACL: "gaja-board", Region: this.region, Rule: "ALL" },
        period: Duration.minutes(5),
        statistic: "Sum",
      }), 200, GT, 1);
      if (config.enableGuardDuty) {
        new events.Rule(this, "ThreatFindings", {
          description: "Send medium and high severity GuardDuty findings to the alert address",
          eventPattern: { source: ["aws.guardduty"], detailType: ["GuardDuty Finding"], detail: { severity: [{ numeric: [">=", 4] }] } },
          targets: [new targets.SnsTopic(alerts)],
        });
      }
    }

    // ------------------------------------------------------------------ what to do next
    new CfnOutput(this, "SiteUrl", { value: `https://${config.domainName}` });
    new CfnOutput(this, "DnsRecordToCreate", {
      description: "Create a CNAME record for the domain that points at this load balancer name",
      value: `${config.domainName} CNAME ${alb.loadBalancerDnsName}`,
    });
    new CfnOutput(this, "FirstSuperAdminPassword", {
      description: "Secrets Manager entry holding the first super admin's initial password",
      value: "gaja-board/first-super-admin-password",
    });
    new CfnOutput(this, "AiProvider", {
      value: onBedrock
        ? `Amazon Bedrock, ${config.bedrockModelId} (AI processing in India)`
        : "Anthropic API, inference pinned to the United States",
    });
    if (anthropicKeySecret) {
      new CfnOutput(this, "AnthropicKeyToSet", {
        description: "Paste the Anthropic API key into this Secrets Manager entry, then force a new deployment of the gaja-board service",
        value: "gaja-board/anthropic-api-key",
      });
    }
  }
}
