import mongoose, { Schema, type Document } from 'mongoose';

export interface IPaymentOrder extends Document {
  userId: string;
  archivedUserId?: string;
  planId: 'plus' | 'pro';
  durationKey: '1m' | '6m' | '12m' | 'lifetime';
  couponCode: string | null;
  originalAmount: number;
  discountAmount: number;
  finalAmount: number;
  currency: 'INR' | 'USD';
  provider: 'mock' | 'razorpay';
  providerOrderId: string;
  providerPaymentId: string | null;
  status: 'pending' | 'paid' | 'failed';
  webhookEvents: string[];
  createdAt: Date;
  updatedAt: Date;
}

const PaymentOrderSchema = new Schema<IPaymentOrder>(
  {
    userId: { type: String, required: true, index: true },
    archivedUserId: { type: String },
    planId: { type: String, enum: ['plus', 'pro'], required: true },
    durationKey: {
      type: String,
      enum: ['1m', '6m', '12m', 'lifetime'],
      required: true,
    },
    couponCode: { type: String, default: null },
    originalAmount: { type: Number, required: true },
    discountAmount: { type: Number, required: true, default: 0 },
    finalAmount: { type: Number, required: true },
    currency: { type: String, enum: ['INR', 'USD'], required: true, default: 'INR' },
    provider: { type: String, enum: ['mock', 'razorpay'], required: true, default: 'mock' },
    providerOrderId: { type: String, required: true, unique: true },
    providerPaymentId: { type: String, default: null },
    status: {
      type: String,
      enum: ['pending', 'paid', 'failed'],
      required: true,
      default: 'pending',
    },
    webhookEvents: { type: [String], default: [] },
  },
  {
    timestamps: true,
    collection: 'PaymentOrders',
  },
);

PaymentOrderSchema.index({ userId: 1, createdAt: -1 });

export default mongoose.models.PaymentOrder ||
  mongoose.model<IPaymentOrder>('PaymentOrder', PaymentOrderSchema, 'PaymentOrders');
