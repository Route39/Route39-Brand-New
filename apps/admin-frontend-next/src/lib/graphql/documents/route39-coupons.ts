import { gql } from "@apollo/client";

const COUPON_FIELDS = `id title code isEnabled startAt expireAt manyTimesUserCanUse discountFlat`;

export const R39_COUPONS_QUERY = gql`
  query Route39Coupons {
    coupons(paging: { limit: 500, offset: 0 }, filter: {}, sorting: [{ field: id, direction: DESC }]) {
      totalCount
      nodes { ${COUPON_FIELDS} }
    }
  }
`;

export const R39_CREATE_COUPON_MUTATION = gql`
  mutation Route39CreateCoupon($input: CouponInput!) {
    createOneCoupon(input: { coupon: $input }) { ${COUPON_FIELDS} }
  }
`;

export const R39_UPDATE_COUPON_MUTATION = gql`
  mutation Route39UpdateCoupon($id: ID!, $input: CouponInput!) {
    updateOneCoupon(input: { id: $id, update: $input }) { ${COUPON_FIELDS} }
  }
`;

export const R39_DELETE_COUPON_MUTATION = gql`
  mutation Route39DeleteCoupon($id: ID!) {
    deleteOneCoupon(input: { id: $id }) { id }
  }
`;
