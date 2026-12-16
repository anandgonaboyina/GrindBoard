import mongoose, { Schema, type Document } from 'mongoose';

export type PlanTierId = 'free' | 'plus' | 'pro';
export type BillingDurationKey = '1m' | '6m' | '12m' | 'lifetime';

export interface DurationPriceTier {
  basePriceInr: number;
  offerPriceInr: number | null;
  basePriceUsd: number;
  offerPriceUsd: number | null;
}

export interface PlanConfigFields {
  planId: PlanTierId;
  displayName: string;
  tagline: string;
  recommended: boolean;
  // Feature quotas (-1 means unlimited)
  maxSyncedNotes: number;
  maxSyncedRoadmaps: number;
  maxItemSizeKb: number;
  analyticsHistoryDays: number;
  allowCloudAudioWallpaper: boolean;
  allowCustomCompanion: boolean;
  // Prepaid Pass pricing by duration
  durations: {
    '1m': DurationPriceTier;
    '6m': DurationPriceTier;
    '12m': DurationPriceTier;
    lifetime: DurationPriceTier;
  };
  // Active Offer Spotlight & Flash Sale Metadata
  offerActive: boolean;
  offerLabel: string | null;
  offerEndsAt: Date | null;
  offerCampaignId: string | null;
  offerHeadline: string | null;
  offerSubtext: string | null;
  offerBannerPngUrl: string | null;
  offerBannerPublicId: string | null;
  offerCouponCode?: string | null;
  offerCouponDiscountPercent?: number | null;
  offerTargetPlan: 'plus' | 'pro';
}

export interface IPlanConfig extends PlanConfigFields, Document {
  updatedAt: Date;
}

const DurationPriceSchema = new Schema<DurationPriceTier>(
  {
    basePriceInr: { type: Number, default: 0 },
    offerPriceInr: { type: Number, default: null },
    basePriceUsd: { type: Number, default: 0 },
    offerPriceUsd: { type: Number, default: null },
  },
  { _id: false },
);

const PlanConfigSchema = new Schema<IPlanConfig>(
  {
    planId: {
      type: String,
      enum: ['free', 'plus', 'pro'],
      required: true,
      unique: true,
    },
    displayName: { type: String, required: true },
    tagline: { type: String, default: '' },
    recommended: { type: Boolean, default: false },
    maxSyncedNotes: { type: Number, required: true, default: 1 },
    maxSyncedRoadmaps: { type: Number, required: true, default: 1 },
    maxItemSizeKb: { type: Number, required: true, default: 250 },
    analyticsHistoryDays: { type: Number, required: true, default: 30 },
    allowCloudAudioWallpaper: { type: Boolean, default: false },
    allowCustomCompanion: { type: Boolean, default: false },
    durations: {
      '1m': { type: DurationPriceSchema, default: () => ({}) },
      '6m': { type: DurationPriceSchema, default: () => ({}) },
      '12m': { type: DurationPriceSchema, default: () => ({}) },
      lifetime: { type: DurationPriceSchema, default: () => ({}) },
    },
    offerActive: { type: Boolean, default: false },
    offerLabel: { type: String, default: null },
    offerEndsAt: { type: Date, default: null },
    offerCampaignId: { type: String, default: null },
    offerHeadline: { type: String, default: null },
    offerSubtext: { type: String, default: null },
    offerBannerPngUrl: { type: String, default: null },
    offerBannerPublicId: { type: String, default: null },
    offerCouponCode: { type: String, default: null },
    offerCouponDiscountPercent: { type: Number, default: null },
    offerTargetPlan: { type: String, enum: ['plus', 'pro'], default: 'pro' },
  },
  {
    timestamps: true,
    collection: 'PlanConfigs',
  },
);

export default mongoose.models.PlanConfig ||
  mongoose.model<IPlanConfig>('PlanConfig', PlanConfigSchema, 'PlanConfigs');
