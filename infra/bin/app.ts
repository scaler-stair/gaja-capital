#!/usr/bin/env node
import { App } from "aws-cdk-lib";
import { GajaBoardStack } from "../lib/gaja-board-stack";
import { readConfig } from "../lib/config";

const app = new App();
const config = readConfig(app);

new GajaBoardStack(app, "GajaBoard", {
  description: "Gaja Capital Board Intelligence: app, database, AI access and security controls in AWS Mumbai",
  // Everything lives in Mumbai. The account comes from the credentials used to deploy.
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: "ap-south-1" },
  terminationProtection: true,
  config,
  tags: { Project: "gaja-board-intelligence", DataResidency: "India", ManagedBy: "cdk" },
});
