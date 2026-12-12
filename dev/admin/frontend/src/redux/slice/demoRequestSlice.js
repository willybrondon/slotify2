import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { apiInstance } from "../../component/api/axiosApi";
import { DangerRight, Success } from "../../component/api/toastServices";

const initialState = {
  items: [],
  isLoading: false,
};

export const getDemoRequests = createAsyncThunk(
  "admin/demoRequest/list",
  async () => apiInstance.get("admin/demoRequest")
);

export const updateDemoRequest = createAsyncThunk(
  "admin/demoRequest/update",
  async ({ id, ...payload }) =>
    apiInstance.patch(`admin/demoRequest/${id}`, payload)
);

export const sendDemoInvite = createAsyncThunk(
  "admin/demoRequest/invite",
  async (id) => apiInstance.post(`admin/demoRequest/${id}/invite`)
);

const demoRequestSlice = createSlice({
  name: "demoRequest",
  initialState,
  extraReducers: (builder) => {
    builder
      .addCase(getDemoRequests.pending, (state) => {
        state.isLoading = true;
      })
      .addCase(getDemoRequests.fulfilled, (state, action) => {
        state.isLoading = false;
        if (action.payload?.status) state.items = action.payload.data || [];
      })
      .addCase(getDemoRequests.rejected, (state) => {
        state.isLoading = false;
      })
      .addCase(updateDemoRequest.fulfilled, (state, action) => {
        if (action.payload?.status && action.payload.data) {
          Success(action.payload.message || "Mis à jour");
          const row = action.payload.data;
          state.items = state.items.map((x) =>
            x._id === row._id ? row : x
          );
        } else if (action.payload && action.payload.status === false) {
          DangerRight(action.payload.message || "Mise à jour impossible");
        }
      })
      .addCase(sendDemoInvite.fulfilled, (state, action) => {
        if (action.payload?.status && action.payload.data) {
          Success(action.payload.message || "E-mail envoyé");
          const row = action.payload.data;
          state.items = state.items.map((x) =>
            x._id === row._id ? row : x
          );
        } else if (action.payload && action.payload.status === false) {
          DangerRight(action.payload.message || "Envoi impossible");
        }
      });
  },
});

export default demoRequestSlice.reducer;
