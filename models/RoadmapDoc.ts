import mongoose, { Schema, type Document } from 'mongoose';

export interface IRoadmapDoc extends Document {
  userId: string;
  roadmapId: string;
  title: string;
  targetDate?: string;
  content: any[]; // nested RoadmapItem[] nodes
  isPinnedSync: boolean;
  sizeBytes: number;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

const RoadmapDocSchema = new Schema<IRoadmapDoc>(
  {
    userId: { type: String, required: true },
    roadmapId: { type: String, required: true },
    title: { type: String, default: 'Untitled Roadmap' },
    targetDate: { type: String, default: '' },
    content: { type: Schema.Types.Mixed, default: [] },
    isPinnedSync: { type: Boolean, default: true },
    sizeBytes: { type: Number, default: 0 },
    sortOrder: { type: Number, default: 0 },
  },
  {
    timestamps: true,
    collection: 'RoadmapDocs',
  },
);

RoadmapDocSchema.index({ userId: 1, updatedAt: -1 });
RoadmapDocSchema.index({ userId: 1, roadmapId: 1 }, { unique: true });

export default mongoose.models.RoadmapDoc ||
  mongoose.model<IRoadmapDoc>('RoadmapDoc', RoadmapDocSchema, 'RoadmapDocs');
